/**
 * Representa la información extraída de un documento de jurisprudencia / resolución.
 */
export interface ScrapedDocument {
  id: string;
  expediente: string;
  administrado: string;
  unidad: string;
  sector: string;
  resolucion: string;
  fecha?: string;
  pdfUrl?: string;
  pdfFormAction?: {
    formId: string;
    targetComponentId: string;
  };
  pdfPath?: string;
  storageType?: 's3' | 'local';
  savedLocation?: string;
  pageNumber?: number;
  metadata?: Record<string, string>;
}

/**
 * Parámetros de configuración general del Scraper.
 */
export interface ScraperConfig {
  baseUrl: string;
  outputDir: string;
  downloadsDir: string;
  requestDelayMs: number;
  maxRetries: number;
  initialBackoffMs: number;
  uploadToS3?: boolean;
  maxPages?: number;
}

/**
 * Registro para documentos cuya descarga de PDF falló (p.ej. error 429 persistente).
 */
export interface FailedDownload {
  documentId: string;
  expediente: string;
  pdfUrlOrAction?: string;
  errorReason: string;
  statusCode?: number;
  attempts: number;
  timestamp: string;
}
