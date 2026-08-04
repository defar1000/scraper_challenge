import * as fs from 'fs';
import * as path from 'path';
import { HttpService } from './httpService';
import { ParserService } from './parserService';
import { S3Service } from './s3Service';
import { FailedDownload, ScrapedDocument, ScraperConfig } from '../types/document';
import { Logger } from '../utils/logger';
import { executeWithRetry, sleep } from '../utils/rateLimiter';

export class ScraperService {
  private httpService: HttpService;
  private s3Service: S3Service;
  private config: ScraperConfig;
  private currentViewState: string = '';
  private currentFormId: string = '';
  private scrapedDocuments: ScrapedDocument[] = [];
  private failedDownloads: FailedDownload[] = [];
  private lastSearchParams: Record<string, string> = {};

  private loadState(): number {
    const stateFile = path.join(this.config.outputDir, 'state.json');
    if (fs.existsSync(stateFile)) {
      try {
        const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
        return state.lastPage || 1;
      } catch (e) {
        Logger.warn('No se pudo leer el archivo de estado, iniciando desde página 1.');
      }
    }
    return 1;
  }

  private saveState(page: number): void {
    const stateFile = path.join(this.config.outputDir, 'state.json');
    fs.writeFileSync(stateFile, JSON.stringify({ lastPage: page, timestamp: new Date().toISOString() }, null, 2));
  }

  constructor(config: Partial<ScraperConfig> = {}) {
    this.httpService = new HttpService();
    this.s3Service = new S3Service();
    this.config = {
      baseUrl:
        config.baseUrl ||
        'https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/faces/page/resultado.xhtml',
      outputDir: config.outputDir || path.join(process.cwd(), 'output'),
      downloadsDir: config.downloadsDir || path.join(process.cwd(), 'downloads'),
      requestDelayMs: config.requestDelayMs ?? 1000,
      maxRetries: config.maxRetries ?? 3,
      initialBackoffMs: config.initialBackoffMs ?? 1500,
      uploadToS3: config.uploadToS3 ?? true,
      maxPages: config.maxPages ?? Infinity,
    };

    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    if (!fs.existsSync(this.config.outputDir)) {
      fs.mkdirSync(this.config.outputDir, { recursive: true });
    }
    if (!fs.existsSync(this.config.downloadsDir)) {
      fs.mkdirSync(this.config.downloadsDir, { recursive: true });
    }
  }

  async initializeSession(): Promise<void> {
    Logger.info(`Inicializando sesión en: ${this.config.baseUrl}`);
    const response = await executeWithRetry(
      () => this.httpService.get(this.config.baseUrl),
      { contextMessage: 'Inicialización GET de sesión JSF' }
    );

    this.currentViewState = ParserService.extractViewState(response.data);
    this.currentFormId = ParserService.extractFormId(response.data);

    Logger.success(`Sesión iniciada con éxito. FormId: "${this.currentFormId}"`);
  }

  async executeSearch(searchParams: Record<string, string> = {}): Promise<ScrapedDocument[]> {
    Logger.info('Ejecutando búsqueda de documentos...');
    
    this.lastSearchParams = searchParams;
    const buttonId = searchParams.buttonId || `${this.currentFormId}:btnBuscar`;

    const formData: Record<string, string> = {
      [this.currentFormId]: this.currentFormId,
      [buttonId]: buttonId,
      'javax.faces.ViewState': this.currentViewState,
      ...searchParams,
    };

    const response = await executeWithRetry(
      () => this.httpService.postForm(this.config.baseUrl, formData),
      { contextMessage: 'POST Búsqueda JSF' }
    );

    // Actualizar el ViewState si el servidor envió uno nuevo
    const newViewState = ParserService.extractViewState(response.data);
    if (newViewState) {
      this.currentViewState = newViewState;
    }

    const documents = ParserService.parseDocuments(response.data);
    this.scrapedDocuments.push(...documents);

    return documents;
  }

  async navigateToPage(
    targetPage: number,
    rowsPerPage: number,
    datatableId: string
  ): Promise<{ html: string; documents: ScrapedDocument[] }> {
    const firstRow = (targetPage - 1) * rowsPerPage;

    Logger.info(`\n📖 Navegando a página ${targetPage} (first=${firstRow}, rows=${rowsPerPage})...`);

    // PrimeFaces requiere estos parámetros para la paginación AJAX del datatable
    const formData: Record<string, string> = {
      ...this.lastSearchParams,
      [this.currentFormId]: this.currentFormId,
      'javax.faces.ViewState': this.currentViewState,
      'javax.faces.partial.ajax': 'true',
      'javax.faces.source': `${datatableId}`,
      'javax.faces.partial.execute': `${datatableId} ${this.currentFormId}`,
      'javax.faces.partial.render': `${datatableId}`,
      [`${datatableId}_pagination`]: 'true',
      [`${datatableId}_first`]: String(firstRow),
      [`${datatableId}_rows`]: String(rowsPerPage),
      [`${datatableId}_encodeFeature`]: 'true',
    };

    const response = await executeWithRetry(
      () => this.httpService.postForm(this.config.baseUrl, formData, {
        'Faces-Request': 'partial/ajax',
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/xml, text/xml, */*; q=0.01'
      }),
      {
        maxRetries: this.config.maxRetries,
        baseDelayMs: this.config.initialBackoffMs,
        contextMessage: `Navegación a página ${targetPage}`,
      }
    );

    // Actualizar ViewState (soporta respuestas AJAX parciales)
    const newViewState = ParserService.extractViewState(response.data);
    if (newViewState) {
      this.currentViewState = newViewState;
    } else {
      Logger.warn('No se encontró ViewState en la respuesta de navegación. Posible pérdida de sesión.');
      // Intentar recuperar sesión si detectamos pérdida
      await this.initializeSession();
      // Re-ejecutar la búsqueda para restaurar el estado de la tabla
      await this.executeSearch(this.lastSearchParams);
      
      // Reintentar la navegación a la página objetivo
      return await this.navigateToPage(targetPage, rowsPerPage, datatableId);
    }

    // Extraer el HTML del CDATA de la respuesta AJAX parcial de PrimeFaces
    const htmlContent = ParserService.parseAjaxResponse(response.data);
    
    const documents = ParserService.parseDocuments(htmlContent);
    return { html: htmlContent, documents };
  }

  async downloadPdf(doc: ScrapedDocument): Promise<boolean> {
    if (!doc.pdfUrl && !doc.pdfFormAction) {
      Logger.warn(`El documento ${doc.expediente} no posee enlace o acción de descarga de PDF.`);
      return false;
    }

    // Nombre de archivo sanitizado
    const safeExpediente = doc.expediente
      .replace(/[\r\n\t]+/g, '_')
      .replace(/[/\\?%*:|\"<>]/g, '_')
      .replace(/\s+/g, '_')
      .substring(0, 50);
    const fileName = `${safeExpediente}_${doc.id}.pdf`;
    const targetFilePath = path.join(this.config.downloadsDir, fileName);

    Logger.info(`Iniciando descarga de PDF para: ${doc.expediente}`);

    try {
      // Descargar PDF como Buffer
      const buffer = await executeWithRetry(
        async () => {
          if (doc.pdfUrl) {
            const downloadUrl = doc.pdfUrl.startsWith('http')
              ? doc.pdfUrl
              : new URL(doc.pdfUrl, this.config.baseUrl).toString();
            const resp = await this.httpService.downloadFileBuffer(downloadUrl);
            return resp.data;
          } else {
            const formData = {
              [doc.pdfFormAction!.formId]: doc.pdfFormAction!.formId,
              [doc.pdfFormAction!.targetComponentId]: doc.pdfFormAction!.targetComponentId,
              'javax.faces.ViewState': this.currentViewState,
            };
            const resp = await this.httpService.downloadFileBuffer(this.config.baseUrl, formData);
            return resp.data;
          }
        },
        {
          maxRetries: this.config.maxRetries,
          baseDelayMs: this.config.initialBackoffMs,
          contextMessage: `Descarga de PDF (${doc.expediente})`,
        }
      );

      // Intentar subir a S3 primero
      try {
        await this.s3Service.ensureBucketExists();
        const s3Uri = await this.s3Service.uploadBuffer(buffer, undefined, fileName);
        doc.storageType = 's3';
        doc.savedLocation = s3Uri;
        Logger.success(`PDF subido a S3: ${s3Uri}`);
      } catch (s3Error: any) {
        // Fallback a guardado local
        Logger.warn(`Fallo al subir a S3, guardando localmente: ${s3Error.message}`);
        fs.writeFileSync(targetFilePath, buffer);
        doc.pdfPath = targetFilePath;
        doc.storageType = 'local';
        doc.savedLocation = targetFilePath;
        Logger.success(`PDF guardado localmente en: ${targetFilePath}`);
      }

      return true;
    } catch (error: any) {
      const statusCode = error?.response?.status;
      Logger.error(`Error final al descargar PDF de ${doc.expediente}: ${error.message}`);

      this.failedDownloads.push({
        documentId: doc.id,
        expediente: doc.expediente,
        pdfUrlOrAction: doc.pdfUrl || JSON.stringify(doc.pdfFormAction),
        errorReason: error.message,
        statusCode: statusCode,
        attempts: this.config.maxRetries,
        timestamp: new Date().toISOString(),
      });

      return false;
    }
  }

  private async processPageDocuments(docs: ScrapedDocument[], pageNum: number): Promise<void> {
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      doc.pageNumber = pageNum;
      Logger.info(`\n--- Página ${pageNum} | Documento [${i + 1}/${docs.length}] ---`);

      await this.downloadPdf(doc);

      // Delay de cortesía entre descargas para no saturar al servidor
      if (i < docs.length - 1) {
        await sleep(this.config.requestDelayMs);
      }
    }
  }

  async run(): Promise<void> {
    await this.initializeSession();

    // Ejecutar búsqueda inicial para obtener la primera página de resultados
    const searchResponse = await executeWithRetry(
      () => this.httpService.postForm(this.config.baseUrl, {
        [this.currentFormId]: this.currentFormId,
        [`${this.currentFormId}:btnBuscar`]: `${this.currentFormId}:btnBuscar`,
        'javax.faces.ViewState': this.currentViewState,
      }),
      { contextMessage: 'POST Búsqueda JSF' }
    );

    // Actualizar ViewState
    const searchViewState = ParserService.extractViewState(searchResponse.data);
    if (searchViewState) {
      this.currentViewState = searchViewState;
    }

    let currentHtml = searchResponse.data;
    let docs = ParserService.parseDocuments(currentHtml);
    this.scrapedDocuments.push(...docs);

    if (docs.length === 0) {
      Logger.warn('No se encontraron documentos en la búsqueda inicial. Reintentando extracción en vista base...');
      const baseResponse = await this.httpService.get(this.config.baseUrl);
      currentHtml = baseResponse.data;
      docs = ParserService.parseDocuments(currentHtml);
      this.scrapedDocuments = docs;
    }

    // Detectar paginación y datatable
    const pagination = ParserService.parsePagination(currentHtml);
    const datatableId = ParserService.parseDatatableWidgetId(currentHtml);
    const maxPages = Math.min(pagination.totalPages, this.config.maxPages ?? Infinity);

    Logger.info(`\n🔢 Total de páginas a procesar: ${maxPages} (de ${pagination.totalPages} disponibles)`);
    Logger.info(`📊 Datatable ID: "${datatableId}"`);

    // Cargar estado para checkpointing
    const startPage = this.loadState();
    Logger.info(`\n🏁 Estado cargado. Iniciando desde página ${startPage}`);

    // Si empezamos desde una página > 1, necesitamos navegar hasta ella
    let currentPage = 1;
    if (startPage > 1) {
      Logger.info(`\n⏩ Saltando páginas hasta la ${startPage}...`);
      for (let p = 2; p <= startPage; p++) {
        await sleep(this.config.requestDelayMs);
        const result = await this.navigateToPage(p, pagination.rowsPerPage, datatableId);
        this.scrapedDocuments.push(...result.documents);
        currentPage = p;
      }
    } else {
      // Procesar página 1 (ya la tenemos)
      Logger.info(`\n========== PÁGINA 1 / ${maxPages} ==========`);
      await this.processPageDocuments(docs, 1);
      this.saveOutputFiles(); // Guardado incremental
      this.saveState(1);
      currentPage = 1;
    }

    // Iterar por las páginas restantes
    for (let page = currentPage + 1; page <= maxPages; page++) {
      Logger.info(`\n========== PÁGINA ${page} / ${maxPages} ==========`);

      // Delay de cortesía antes de navegar a la siguiente página
      await sleep(this.config.requestDelayMs);

      try {
        const result = await this.navigateToPage(page, pagination.rowsPerPage, datatableId);

        if (result.documents.length === 0) {
          Logger.warn(`Página ${page} no retornó documentos. Finalizando paginación.`);
          break;
        }

        this.scrapedDocuments.push(...result.documents);
        await this.processPageDocuments(result.documents, page);
        this.saveOutputFiles(); // Guardado incremental tras cada página
        this.saveState(page);
      } catch (error: any) {
        Logger.error(`Error al navegar a página ${page}: ${error.message}. Continuando...`);
        break;
      }
    }

    Logger.success(`\n🏁 Scraping completo. Total documentos procesados: ${this.scrapedDocuments.length}`);
    this.saveOutputFiles();
  }

  private saveOutputFiles(): void {
    const docsFile = path.join(this.config.outputDir, 'documents.json');
    const failedFile = path.join(this.config.outputDir, 'failed_downloads.json');

    fs.writeFileSync(docsFile, JSON.stringify(this.scrapedDocuments, null, 2), 'utf-8');
    fs.writeFileSync(failedFile, JSON.stringify(this.failedDownloads, null, 2), 'utf-8');

    Logger.success(`\n🎉 Scraping finalizado.`);
    Logger.info(`📄 Documentos procesados guardados en: ${docsFile}`);
    if (this.failedDownloads.length > 0) {
      Logger.warn(`⚠️ Descargas fallidas guardadas en: ${failedFile} (${this.failedDownloads.length} fallos)`);
    } else {
      Logger.success(`✨ No se registraron descargas fallidas.`);
    }
  }
}
