# Scraper Challenge

Este proyecto es un scraper robusto desarrollado en **TypeScript** diseñado para extraer información y descargar documentos (PDFs) de sitios web basados en **JSF (JavaServer Faces)**, específicamente aquellos que utilizan **PrimeFaces**.

El scraper opera mediante peticiones HTTP directas, evitando el uso de navegadores automatizados (como Puppeteer o Playwright), lo que lo hace más ligero y eficiente.

## 🚀 Características Principales

*   **Sin Navegador**: Utiliza `axios` y `cheerio` para una navegación rápida y eficiente.
*   **Manejo de Errores 429**: Implementa reintentos automáticos con **backoff exponencial** para gestionar las limitaciones de tasa del servidor.
*   **Checkpointing**: El scraper guarda su estado (`state.json`), permitiendo reanudar la ejecución desde la última página procesada en caso de interrupciones.
*   **Almacenamiento Flexible**: Soporta subida automática de archivos a **AWS S3** con fallback a almacenamiento local.
*   **Configurable**: Permite seleccionar el sitio objetivo, limitar el número de páginas y ajustar los tiempos de espera.

## 🛠️ Cómo empezar

### Requisitos previos
*   Node.js (v20+ recomendado)
*   npm
*   Docker (opcional, para entorno completo o LocalStack)

### Instalación
```bash
npm install
```

### Ejecución
El scraper se ejecuta mediante el comando `npm start`.

```bash
# Ejecución básica (Sitio principal - Requiere VPN a Perú)
npm start

# Ejecución con sitio alternativo (Sin VPN)
npm start -- --use-alt

# Limitar el número de páginas a procesar
npm start -- --max-pages=5
```

> **Nota:** Si no se configura AWS S3, el scraper guardará automáticamente los archivos descargados en el directorio local `./downloads`.

### Ejecución Local
Puedes ejecutar el scraper directamente en tu máquina. Si no se configura AWS S3, los archivos se guardarán localmente en `./downloads`.

```bash
npm start
```

### Ejecución Local con LocalStack
Si deseas usar S3 localmente, primero levanta LocalStack con Docker Compose y luego ejecuta el scraper:

```bash
# Levantar solo LocalStack
docker-compose up -d localstack

# Ejecutar el scraper (apuntando a LocalStack)
npm start
```

### Ejecución Full Docker
Para ejecutar tanto el scraper como LocalStack juntos en un entorno orquestado:

```bash
# Levantar todo el entorno
docker-compose up
```

### Variables de Entorno
Puedes configurar el comportamiento del scraper mediante las siguientes variables de entorno:

| Variable | Descripción | Valor por defecto |
| :--- | :--- | :--- |
| `S3_BUCKET_NAME` | Nombre del bucket S3 donde se guardarán los PDFs. | `scraper-bucket` |
| `AWS_ENDPOINT` | URL del endpoint de S3 (útil para LocalStack). | `http://localhost:4566` |
| `AWS_REGION` | Región de AWS. | `us-east-1` |
| `AWS_ACCESS_KEY_ID` | ID de clave de acceso de AWS. | `test` |
| `AWS_SECRET_ACCESS_KEY` | Clave secreta de acceso de AWS. | `test` |
| `USE_ALT` | Si se establece en `true`, usa el sitio alternativo (OEFA). | `false` |

## 📦 Scripts Disponibles

| Script | Descripción |
| :--- | :--- |
| `npm start` | Inicia el scraper (usa `tsx` para ejecutar TypeScript directamente). |
| `npm run dev` | Alias de `start`. |
| `npm run s3:ls` | Lista los archivos en el bucket de S3 configurado. |
| `npm run s3:sync` | Sincroniza archivos locales con S3. |

## 🏗️ Estructura del Proyecto

*   `src/index.ts`: Punto de entrada, maneja los argumentos de línea de comandos y la configuración inicial.
*   `src/services/`:
    *   `scraperService.ts`: Lógica principal de navegación, paginación y descarga.
    *   `httpService.ts`: Gestión de peticiones HTTP y cookies.
    *   `parserService.ts`: Extracción de datos mediante `cheerio`.
    *   `s3Service.ts`: Integración con AWS S3.
*   `src/utils/`:
    *   `rateLimiter.ts`: Lógica de reintentos y backoff.
    *   `logger.ts`: Sistema de logging para monitoreo.

## ⚠️ Notas sobre el Desafío
Este proyecto fue desarrollado como parte de un desafío técnico. El sitio principal (`jurisprudencia.pj.gob.pe`) requiere conexión desde Perú. Se ha incluido un sitio alternativo (`publico.oefa.gob.pe`) para pruebas de desarrollo sin restricciones geográficas.