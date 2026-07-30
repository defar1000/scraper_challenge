import * as path from 'path';
import { S3Service } from '../services/s3Service';
import { Logger } from '../utils/logger';

async function main() {
  Logger.info('==================================================');
  Logger.info('    📦 S3 BUCKET INSPECTOR (LOCALSTACK)         ');
  Logger.info('==================================================');

  const s3Service = new S3Service();
  const isSyncMode = process.argv.includes('--sync') || process.argv.includes('-s');

  try {
    const items = await s3Service.listPdfs();

    if (items.length === 0) {
      Logger.warn('El bucket de S3 está vacío o no contiene objetos PDF.');
      return;
    }

    Logger.success(`Se encontraron ${items.length} objetos en S3:\n`);

    for (const item of items) {
      const sizeKb = item.size ? (item.size / 1024).toFixed(2) : '0';
      const modified = item.lastModified ? item.lastModified.toISOString() : 'N/A';
      Logger.info(` 📄 [Key]: ${item.key} | [Tamaño]: ${sizeKb} KB | [Fecha]: ${modified}`);
    }

    if (isSyncMode) {
      const syncDir = path.join(process.cwd(), 's3-downloads');
      Logger.info(`\nSincronizando/Descargando objetos de S3 a la carpeta local: ${syncDir}...`);

      for (const item of items) {
        const localPath = path.join(syncDir, item.key);
        Logger.info(`Descargando ${item.key} -> ${localPath}`);
        await s3Service.downloadObject(item.key, localPath);
      }
      Logger.success(`✨ Sincronización completada. Archivos disponibles en: ${syncDir}`);
    } else {
      Logger.info('\n💡 Tip: Ejecuta `npm run s3:sync` para sincronizar y descargar los PDFs de S3 a la carpeta `s3-downloads/`.');
    }
  } catch (error: any) {
    Logger.error(`Error al acceder al bucket S3 de LocalStack: ${error.message}`);
    Logger.warn('Asegúrate de que LocalStack está ejecutándose con `docker compose up -d`.');
  }
}

main();
