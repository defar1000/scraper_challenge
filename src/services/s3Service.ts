import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  GetObjectCommand,
  HeadBucketCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../utils/logger';

export interface S3Config {
  endpoint: string;
  region: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3Service {
  private s3Client: S3Client;
  private bucketName: string;

  constructor(config: Partial<S3Config> = {}) {
    this.bucketName = config.bucketName || process.env.S3_BUCKET_NAME || 'scraper-bucket';

    const endpoint = config.endpoint || process.env.AWS_ENDPOINT || 'http://localhost:4566';
    const region = config.region || process.env.AWS_REGION || 'us-east-1';
    const accessKeyId = config.accessKeyId || process.env.AWS_ACCESS_KEY_ID || 'test';
    const secretAccessKey = config.secretAccessKey || process.env.AWS_SECRET_ACCESS_KEY || 'test';

    this.s3Client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true, // Requerido para LocalStack
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }

  /**
   * Verifica la existencia del bucket o lo crea si no existe.
   */
  async ensureBucketExists(): Promise<void> {
    try {
      await this.s3Client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
    } catch (error: any) {
      if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
        Logger.info(`El bucket "${this.bucketName}" no existe. Creándolo...`);
        await this.s3Client.send(new CreateBucketCommand({ Bucket: this.bucketName }));
        Logger.success(`Bucket "${this.bucketName}" creado con éxito.`);
      } else {
        Logger.warn(`Advertencia al verificar bucket S3 (${this.bucketName}): ${error.message}`);
      }
    }
  }

  /**
   * Suba un archivo PDF local al bucket de S3.
   * @param localFilePath Ruta del archivo en el sistema local.
   * @param s3Key Clave/Ruta dentro del bucket S3 (opcional).
   * @returns URL o URI del objeto en S3.
   */
  /**
   * Sube un buffer directamente a S3 (sin crear archivo temporal).
   * @param buffer Buffer del archivo PDF.
   * @param s3Key Clave dentro del bucket (opcional, por defecto nombre del archivo).
   */
  async uploadBuffer(buffer: Buffer, s3Key?: string, fileName?: string): Promise<string> {
    const key = s3Key || (fileName ? `pdfs/${fileName}` : undefined);
    if (!key) {
      throw new Error('Debe proporcionar s3Key o fileName para generar la clave S3');
    }
    Logger.info(`Subiendo Buffer PDF a LocalStack S3: s3://${this.bucketName}/${key}`);
    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: buffer,
        ContentType: 'application/pdf',
      })
    );
    const s3Uri = `s3://${this.bucketName}/${key}`;
    Logger.success(`Buffer PDF subido correctamente a S3: ${s3Uri}`);
    return s3Uri;
  }

  /**
   * Lista todos los objetos PDF alojados en el bucket S3.
   */
  async listPdfs(): Promise<{ key: string; size?: number; lastModified?: Date }[]> {
    const command = new ListObjectsV2Command({
      Bucket: this.bucketName,
    });

    const response = await this.s3Client.send(command);
    if (!response.Contents || response.Contents.length === 0) {
      return [];
    }

    return response.Contents.map((item) => ({
      key: item.Key || '',
      size: item.Size,
      lastModified: item.LastModified,
    }));
  }

  /**
   * Descarga un objeto de S3 y lo guarda en el sistema de archivos local.
   */
  async downloadObject(s3Key: string, localTargetPath: string): Promise<void> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: s3Key,
    });

    const response = await this.s3Client.send(command);
    if (!response.Body) {
      throw new Error(`Objeto vacío devuelto por S3 para la clave: ${s3Key}`);
    }

    const byteArray = await response.Body.transformToByteArray();
    const dir = path.dirname(localTargetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(localTargetPath, Buffer.from(byteArray));
  }
}
