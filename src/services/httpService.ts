import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import { wrapper } from 'axios-cookiejar-support';
import { CookieJar } from 'tough-cookie';
import { Logger } from '../utils/logger';

/**
 * Cliente HTTP personalizado que administra sesiones y cookies automáticas (JSESSIONID)
 * para interactuar con aplicaciones JSF (JavaServer Faces).
 */
export class HttpService {
  private client: AxiosInstance;
  private cookieJar: CookieJar;

  constructor() {
    this.cookieJar = new CookieJar();
    
    // Instancia de Axios envuelta con soporte para CookieJar
    this.client = wrapper(
      axios.create({
        withCredentials: true,
        timeout: 30000,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept':
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
      })
    );
    (this.client.defaults as any).jar = this.cookieJar;
  }

  /**
   * Realiza una petición GET inicial para obtener la página y la cookie de sesión.
   */
  async get(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<string>> {
    Logger.debug(`GET Request a: ${url}`);
    return this.client.get<string>(url, config);
  }

  /**
   * Envía un formulario POST codificado en x-www-form-urlencoded (requerido por JSF).
   */
  async postForm(
    url: string,
    formData: Record<string, string>,
    additionalHeaders?: Record<string, string>
  ): Promise<AxiosResponse<string>> {
    Logger.debug(`POST Form Request a: ${url}`);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(formData)) {
      params.append(key, value);
    }

    return this.client.post<string>(url, params.toString(), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        ...additionalHeaders,
      },
    });
  }

  /**
   * Realiza la descarga de un recurso binario (como un PDF) como Buffer en memoria.
   */
  async downloadFileBuffer(
    url: string,
    formData?: Record<string, string>
  ): Promise<AxiosResponse<Buffer>> {
    Logger.debug(`Descargando Buffer desde: ${url}`);

    if (formData) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(formData)) {
        params.append(key, value);
      }
      return this.client.post<Buffer>(url, params.toString(), {
        responseType: 'arraybuffer',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
    }

    return this.client.get<Buffer>(url, {
      responseType: 'arraybuffer',
    });
  }

  /**
   * Realiza la descarga de un recurso binario (como un PDF) como Stream.
   */
  async downloadFileStream(
    url: string,
    formData?: Record<string, string>
  ): Promise<AxiosResponse<NodeJS.ReadableStream>> {
    Logger.debug(`Descargando Stream desde: ${url}`);
    
    if (formData) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(formData)) {
        params.append(key, value);
      }
      return this.client.post<NodeJS.ReadableStream>(url, params.toString(), {
        responseType: 'stream',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      });
    }

    return this.client.get<NodeJS.ReadableStream>(url, {
      responseType: 'stream',
    });
  }

  /**
   * Obtiene la jarra de cookies actual (útil para depuración o reinspección).
   */
  getCookieJar(): CookieJar {
    return this.cookieJar;
  }
}
