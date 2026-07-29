import { Logger } from './logger';

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  contextMessage?: string;
}

/**
 * Función utilitaria para pausar la ejecución durante `ms` milisegundos.
 */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ejecuta una función asíncrona reintentando en caso de error 429 o fallos de red,
 * aplicando el algoritmo de Backoff Exponencial.
 *
 * Fórmula: Delay = BaseDelay * (2 ^ intento) + Jitter
 */
export async function executeWithRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const context = options.contextMessage ?? 'Operación';

  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (error: any) {
      attempt++;
      const statusCode = error?.response?.status;
      const isRateLimit = statusCode === 429;
      const isServerError = statusCode && statusCode >= 500;
      const isNetworkError =
        error.code === 'ECONNRESET' ||
        error.code === 'ETIMEDOUT' ||
        error.code === 'ENOTFOUND' ||
        error.code === 'ERR_NETWORK';

      const isRetryable = (isRateLimit || isServerError || isNetworkError) && error.code !== 'ENOENT';

      if (!isRetryable || attempt > maxRetries) {
        if (isRateLimit) {
          Logger.error(
            `[429 Too Many Requests] ${context} falló después de ${maxRetries} reintentos.`
          );
        } else {
          Logger.error(
            `${context} falló con status ${statusCode || error.message} (Intento ${attempt}/${maxRetries}).`
          );
        }
        throw error;
      }

      // Cálculo de backoff exponencial con jitter (variación aleatoria para no saturar al servidor)
      const exponentialFactor = Math.pow(2, attempt - 1);
      const jitter = Math.floor(Math.random() * 500);
      const delayMs = baseDelayMs * exponentialFactor + jitter;

      Logger.warn(
        `⚠️ Error ${statusCode || error.code || 'de red'} en ${context}. ` +
          `Reintentando en ${delayMs}ms (Intento ${attempt} de ${maxRetries})...`
      );

      await sleep(delayMs);
    }
  }
}
