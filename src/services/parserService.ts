import * as cheerio from 'cheerio';
import { ScrapedDocument } from '../types/document';
import { Logger } from '../utils/logger';

/**
 * Servicio encargado de parsear el HTML retornado por aplicaciones JSF/PrimeFaces.
 */
export class ParserService {
  /**
   * Extrae el valor del token oculto `javax.faces.ViewState`.
   * Soporta tanto HTML completo como respuestas AJAX parciales de PrimeFaces.
   */
  static extractViewState(html: string): string {
    if (html.includes('<partial-response')) {
      const viewStateMatch = html.match(
        /<update\s+id="[^"]*javax\.faces\.ViewState[^"]*"\s*>\s*<!\[CDATA\[(.*?)\]\]>/s
      );
      if (viewStateMatch) {
        return viewStateMatch[1];
      }
    }

    const $ = cheerio.load(html);
    const viewState = $('input[name="javax.faces.ViewState"]').val();

    if (!viewState || typeof viewState !== 'string') {
      Logger.warn('No se encontró el campo javax.faces.ViewState en el HTML.');
      return '';
    }

    return viewState;
  }

  /**
   * Extrae el contenido HTML de una respuesta AJAX parcial de PrimeFaces.
   * PrimeFaces envuelve el HTML actualizado en:
   * <partial-response><changes><update id="componentId"><![CDATA[...HTML...]]></update></changes></partial-response>
   */
  static parseAjaxResponse(xmlResponse: string): string {
    if (!xmlResponse.includes('<partial-response')) {
      return xmlResponse; // No es AJAX, devolver tal cual
    }

    const updateBlocks: string[] = [];
    const regex = /<update\s+id="([^"]*)"[^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/update>/g;
    let match;

    while ((match = regex.exec(xmlResponse)) !== null) {
      const updateId = match[1];
      const content = match[2];

      if (updateId !== 'javax.faces.ViewState' && content.trim().length > 0) {
        updateBlocks.push(content);
      }
    }

    if (updateBlocks.length === 0) {
      Logger.warn('No se encontraron bloques de contenido en la respuesta AJAX.');
      return xmlResponse;
    }

    return updateBlocks.join('\n');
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
    // Si el HTML es solo un fragmento de filas <tr>, envolverlo para que cheerio lo procese bien
    let processedHtml = html;
    if (html.trim().startsWith('<tr')) {
      processedHtml = `<table><tbody>${html}</tbody></table>`;
    }

    const $ = cheerio.load(processedHtml);
    const documents: ScrapedDocument[] = [];

    const cleanText = (text: string): string => text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

    const rows = $('tbody[id$=":dt_data"] tr, tbody.ui-datatable-data tr, tr[data-ri]');

    rows.each((index, element) => {
      const row = $(element);
      const cells = row.find('td');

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

      const clickable = row.find('a[onclick*="mojarra.jsfcljs"], a[href*=".pdf"], a[href*="download"]').first();

      if (clickable.length > 0) {
        const href = clickable.attr('href');
        const onclick = clickable.attr('onclick') || '';

        if (href && (href.includes('.pdf') || href.includes('download') || (href.startsWith('http') && !href.endsWith('#')))) {
          pdfUrl = href;
        } else if (onclick.includes('mojarra.jsfcljs')) {
          const match = onclick.match(/'([^']+)'\s*:\s*'([^']+)'/);
          const targetId = match ? match[1] : clickable.attr('id');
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
  static parsePagination(html: string): {
    currentPage: number;
    totalPages: number;
    totalRecords: number;
    rowsPerPage: number;
    paginatorId: string;
    nextButtonId: string;
  } {
    const $ = cheerio.load(html);

    // Buscar el componente paginator de PrimeFaces
    const paginatorContainer = $('.ui-paginator').first();
    const paginatorId = paginatorContainer.closest('[id]').attr('id') || '';

    // Extraer el texto del indicador de página actual
    const paginatorText = $('.ui-paginator-current').text().trim();

    let currentPage = 1;
    let totalPages = 1;
    let totalRecords = 0;

    const matchPageOf = paginatorText.match(/[Pp]ágina\s+(\d+)\s+de\s+(\d+)/i);
    const matchRecordRange = paginatorText.match(/(\d+)\s*-\s*(\d+)\s+de\s+(\d+)/i);
    const matchParenOf = paginatorText.match(/\((\d+)\s+of\s+(\d+)\)/i);

    if (matchPageOf) {
      currentPage = parseInt(matchPageOf[1], 10);
      totalPages = parseInt(matchPageOf[2], 10);
    } else if (matchRecordRange) {
      const firstRecord = parseInt(matchRecordRange[1], 10);
      const lastRecord = parseInt(matchRecordRange[2], 10);
      totalRecords = parseInt(matchRecordRange[3], 10);
      const rowsPerPage = lastRecord - firstRecord + 1;
      currentPage = Math.ceil(firstRecord / rowsPerPage);
      totalPages = Math.ceil(totalRecords / rowsPerPage);
    } else if (matchParenOf) {
      currentPage = parseInt(matchParenOf[1], 10);
      totalPages = parseInt(matchParenOf[2], 10);
    }

    const matchTotalReg = paginatorText.match(/\((\d+)\s+registros?\)/i);
    if (matchTotalReg) {
      totalRecords = parseInt(matchTotalReg[1], 10);
    }

    let rowsPerPage = 10;
    const rowsSelect = $('select.ui-paginator-rpp-options');
    if (rowsSelect.length > 0) {
      const selectedVal = rowsSelect.find('option:selected').val();
      if (selectedVal) {
        rowsPerPage = parseInt(String(selectedVal), 10) || 10;
      }
    } else if (matchRecordRange) {
      const first = parseInt(matchRecordRange[1], 10);
      const last = parseInt(matchRecordRange[2], 10);
      rowsPerPage = last - first + 1;
    }

    // Buscar el botón de "siguiente página"
    const nextButton = paginatorContainer.find('.ui-paginator-next, a[aria-label="Next Page"], .ui-paginator-page + .ui-paginator-next');
    const nextButtonId = nextButton.attr('id') || '';

    Logger.info(
      `📄 Paginación detectada: Página ${currentPage}/${totalPages}` +
      (totalRecords ? ` (${totalRecords} registros)` : '') +
      ` | Rows/Page: ${rowsPerPage}`
    );

    return { currentPage, totalPages, totalRecords, rowsPerPage, paginatorId, nextButtonId };
  }

  /**
   * Extrae el ID del widget de datos (datatable) de PrimeFaces para construir los parámetros
   * de paginación correctos.
   */
  static parseDatatableWidgetId(html: string): string {
    const $ = cheerio.load(html);

    // PrimeFaces usa un div con class ui-datatable y un id que es la base para el paginator
    const datatable = $('div.ui-datatable[id], table.ui-datatable[id]').first();
    return datatable.attr('id') || '';
  }
}
