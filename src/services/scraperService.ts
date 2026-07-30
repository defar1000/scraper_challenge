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
    };

    this.ensureDirectories();
  }

  /**
   * Crea los directorios de salida si no existen.
   */
  private ensureDirectories(): void {
    if (!fs.existsSync(this.config.outputDir)) {
      fs.mkdirSync(this.config.outputDir, { recursive: true });
    }
    if (!fs.existsSync(this.config.downloadsDir)) {
      fs.mkdirSync(this.config.downloadsDir, { recursive: true });
    }
  }

  /**
   * Inicializa la sesión realizando un GET inicial a la página.
   */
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

  /**
   * Ejecuta la búsqueda de documentos mediante POST JSF si la página lo requiere.
   */
  async executeSearch(searchParams: Record<string, string> = {}): Promise<ScrapedDocument[]> {
    Logger.info('Ejecutando búsqueda de documentos...');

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

  /**
   * Descarga el PDF asociado a un documento con reintentos y Exponential Backoff ante errores
   */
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

  /**
   * Ejecuta el scraping completo: inicialización, extracción y descarga con retardos (delays).
   */
  async run(): Promise<void> {
    await this.initializeSession();

    // Intentar extraer documentos de la vista inicial o tras búsqueda
    let docs = await this.executeSearch();

    if (docs.length === 0) {
      Logger.warn('No se encontraron documentos en la búsqueda inicial. Reintentando extracción en vista base...');
      const baseResponse = await this.httpService.get(this.config.baseUrl);
      docs = ParserService.parseDocuments(baseResponse.data);
      this.scrapedDocuments = docs;
    }

    Logger.info(`Procesando ${docs.length} documentos encontrados...`);

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      Logger.info(`\n--- Documento [${i + 1}/${docs.length}] ---`);
      
      await this.downloadPdf(doc);

      // Delay de cortesía entre descargas para no saturar al servidor
      if (i < docs.length - 1) {
        Logger.debug(`Esperando ${this.config.requestDelayMs}ms antes de la siguiente petición...`);
        await sleep(this.config.requestDelayMs);
      }
    }

    this.saveOutputFiles();
  }

  /**
   * Guarda los resultados extraídos y el registro de fallos en la carpeta output.
   */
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
