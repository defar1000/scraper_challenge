/**
 * Utilidad de logging formateado para el scraper.
 */
export class Logger {
  private static getTimestamp(): string {
    return new Date().toISOString();
  }

  static info(message: string, ...args: any[]): void {
    console.log(`[${this.getTimestamp()}] ℹ️  INFO: ${message}`, ...args);
  }

  static success(message: string, ...args: any[]): void {
    console.log(`[${this.getTimestamp()}] ✅ SUCCESS: ${message}`, ...args);
  }

  static warn(message: string, ...args: any[]): void {
    console.warn(`[${this.getTimestamp()}] ⚠️  WARN: ${message}`, ...args);
  }

  static error(message: string, ...args: any[]): void {
    console.error(`[${this.getTimestamp()}] ❌ ERROR: ${message}`, ...args);
  }

  static debug(message: string, ...args: any[]): void {
    if (process.env.DEBUG) {
      console.log(`[${this.getTimestamp()}] 🐛 DEBUG: ${message}`, ...args);
    }
  }
}
