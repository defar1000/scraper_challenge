import * as cheerio from 'cheerio';
import { ScrapedDocument } from '../types/document';
import { Logger } from '../utils/logger';

/**
 * Servicio encargado de parsear el HTML retornado por aplicaciones JSF/PrimeFaces.
 */
export class ParserService {
  /**
   * Extrae el valor del token oculto `javax.faces.ViewState`.
   * En JSF, este token es obligatorio para cualquier petición POST posterior.
   */
  static extractViewState(html: string): string {
    const $ = cheerio.load(html);
    const viewState = $('input[name="javax.faces.ViewState"]').val();

    if (!viewState || typeof viewState !== 'string') {
      Logger.warn('No se encontró el campo javax.faces.ViewState en el HTML.');
      return '';
    }

    Logger.debug(`ViewState extraído correctamente (${viewState.substring(0, 30)}...)`);
    return viewState;
  }

  /**
   * Extrae el ID del formulario principal de la página.
   */
  static extractFormId(html: string): string {
    const $ = cheerio.load(html);
    const formId = $('form').first().attr('id') || $('form').first().attr('name') || '';
    return formId;
  }

  /**
   * Extrae los documentos de la tabla de resultados.
   */
  static parseDocuments(html: string): ScrapedDocument[] {
    const $ = cheerio.load(html);
    const documents: ScrapedDocument[] = [];

    // Función auxiliar para limpiar espacios, tabulaciones y saltos de línea
    const cleanText = (text: string): string => text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

    // Buscar filas exclusivamente en los tbody de datos de PrimeFaces / JSF
    const rows = $('tbody[id$=":dt_data"] tr, tbody.ui-datatable-data tr');

    rows.each((index, element) => {
      const row = $(element);
      const cells = row.find('td');

      // Ignorar filas de mensajes vacíos, filtros o cabeceras
      if (
        cells.length < 3 ||
        row.hasClass('ui-datatable-empty-message') ||
        row.closest('.tablaFiltros').length > 0 ||
        row.closest('thead').length > 0
      ) {
        return;
      }

      const cellTexts: string[] = [];
      cells.each((_, cell) => {
        cellTexts.push(cleanText($(cell).text()));
      });

      // Extraer enlace o botón de PDF si existe
      let pdfUrl: string | undefined = undefined;
      let pdfFormAction: { formId: string; targetComponentId: string } | undefined = undefined;

      const pdfLink = row.find('a[href*=".pdf"], a[href*="download"], a[target="_blank"]');
      if (pdfLink.length > 0) {
        pdfUrl = pdfLink.attr('href');
      }

      // En JSF PrimeFaces, la descarga de archivo se encuentra en la celda del archivo (última celda)
      const lastCell = cells.last();
      const clickable = lastCell.find('a, button, input, img, span[id]').first();

      if (clickable.length > 0) {
        const href = clickable.attr('href');
        if (href && (href.includes('.pdf') || href.includes('download') || (href.startsWith('http') && !href.endsWith('#')))) {
          pdfUrl = href;
        } else {
          // Si no es un href directo, es una acción de formulario JSF (POST)
          const targetId =
            clickable.attr('id') ||
            clickable.closest('a').attr('id') ||
            clickable.closest('[id]').attr('id');

          const formId = clickable.closest('form').attr('id') || 'listarDetalleInfraccionRAAForm';

          if (targetId) {
            pdfFormAction = {
              formId: formId,
              targetComponentId: targetId,
            };
          }
        }
      }

      // Mapear campos básicos
      const expediente = cellTexts[1] || cellTexts[0] || `DOC-${index + 1}`;
      const administrado = cellTexts[2] || '';
      const unidad = cellTexts[3] || '';
      const sector = cellTexts[4] || '';
      const resolucion = cellTexts[5] || cellTexts[1] || '';

      documents.push({
        id: `doc_${index + 1}_${Date.now()}`,
        expediente,
        administrado,
        unidad,
        sector,
        resolucion,
        pdfUrl,
        pdfFormAction,
      });
    });

    Logger.info(`Se parsearon ${documents.length} documentos del HTML actual.`);
    return documents;
  }

  /**
   * Extrae la información de la paginación de PrimeFaces si está disponible.
   */
  static parsePagination(html: string): { currentPage: number; totalPages: number; totalRecords: number } {
    const $ = cheerio.load(html);
    const paginatorText = $('.ui-paginator-current').text().trim();

    // Ejemplo de texto: "Página 1 de 5 (50 registros)"
    const match = paginatorText.match(/Página\s+(\d+)\s+de\s+(\d+)(?:\s+\((\d+)\s+registros\))?/i);

    if (match) {
      return {
        currentPage: parseInt(match[1], 10),
        totalPages: parseInt(match[2], 10),
        totalRecords: match[3] ? parseInt(match[3], 10) : 0,
      };
    }

    return { currentPage: 1, totalPages: 1, totalRecords: 0 };
  }
}
