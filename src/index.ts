import { ScraperService } from './services/scraperService';
import { Logger } from './utils/logger';

async function main() {
  Logger.info('==================================================');
  Logger.info('    🚀 SCRAPER CHALLENGE - TYPESCRIPT & CHEERIO   ');
  Logger.info('==================================================');

  // Permitir seleccionar la URL objetivo vía argumento de terminal o variable de entorno
  // Ejemplo: npm start -- --use-alt
  const useAlternativeUrl = process.argv.includes('--use-alt') || process.env.USE_ALT === 'true';

  const targetUrl = useAlternativeUrl
    ? 'https://publico.oefa.gob.pe/repdig/consulta/consultaTfa.xhtml'
    : 'https://jurisprudencia.pj.gob.pe/jurisprudenciaweb/faces/page/resultado.xhtml';

  Logger.info(`Objetivo seleccionado: ${useAlternativeUrl ? 'Sitio Alternativo OEFA (Sin VPN)' : 'Sitio Principal PJ Jurisprudencia (Requiere VPN)'}`);
  Logger.info(`URL: ${targetUrl}`);

  // Permitir limitar páginas vía --max-pages=N
  const maxPagesArg = process.argv.find(arg => arg.startsWith('--max-pages='));
  const maxPages = maxPagesArg ? parseInt(maxPagesArg.split('=')[1], 10) : undefined;

  if (maxPages) {
    Logger.info(`📄 Límite de páginas configurado: ${maxPages}`);
  }

  const scraper = new ScraperService({
    baseUrl: targetUrl,
    requestDelayMs: 1500, // Retardo de 1.5s entre descargas
    maxRetries: 3,        // Máximo 3 reintentos ante error 429
    initialBackoffMs: 1000,
    maxPages,
  });

  try {
    await scraper.run();
  } catch (error: any) {
    Logger.error(`Fallo crítico durante la ejecución del scraper: ${error.message}`);
    process.exit(1);
  }
}

main();
