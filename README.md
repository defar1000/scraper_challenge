# Scraper Challenge - TypeScript & Cheerio 🚀

Scraper en TypeScript desde cero diseñado para extraer resoluciones y documentos de sitios web de Jurisprudencia basados en **JavaServer Faces (JSF)** / PrimeFaces, descargando los PDFs asociados y gestionando errores de **Rate Limiting (HTTP 429)** con **Exponential Backoff**.

---

## 🛠️ Tecnologías Utilizadas

- **TypeScript** (Target ES2022 / NodeNext)
- **Node.js**
- **Axios** + **axios-cookiejar-support** + **tough-cookie** (Manejo de sesión y cookies `JSESSIONID`)
- **Cheerio** (Parsing del DOM HTML para extraer `javax.faces.ViewState` y tablas de datos)

---

## 💡 Arquitectura y Conceptos JSF

Dado que el sitio web utiliza **JavaServer Faces (`.xhtml`)**:
1. **Manejo de Sesión (`JSESSIONID`)**: Axios almacena la cookie emitida en la primera petición GET.
2. **Token de Estado (`javax.faces.ViewState`)**: Se extrae dinámicamente con Cheerio del HTML devuelto por el servidor y se adjunta a cada petición `POST` posterior.
3. **Control de Frecuencia y Retries (429)**: Ante respuestas `429 Too Many Requests` o fallos temporales de red, el servicio aplica un algoritmo de **Backoff Exponencial con Jitter**:
   $$\text{Delay} = \text{BaseDelay} \times 2^{\text{Intento}} + \text{Jitter}$$

---

## 📁 Estructura del Proyecto

```
scraper-challenge/
├── src/
│   ├── types/
│   │   └── document.ts      # Interfaces TypeScript (Documentos, Configuración, Fallos)
│   ├── utils/
│   │   ├── logger.ts        # Sistema de logs formateados con timestamps
│   │   └── rateLimiter.ts   # Algoritmo de Exponential Backoff y retries
│   ├── services/
│   │   ├── httpService.ts   # Cliente HTTP con Cookie Jar
│   │   ├── parserService.ts # Parser HTML con Cheerio (ViewState, Tabla y PDFs)
│   │   └── scraperService.ts# Orquestador del flujo de scraping y descargas
│   └── index.ts             # Punto de entrada CLI
├── downloads/               # Carpeta donde se guardan los archivos PDF descargados
├── output/                  # Archivos JSON con resultados (documents.json, failed_downloads.json)
├── dist/                    # Código JavaScript compilado
├── tsconfig.json            # Configuración de TypeScript
└── package.json             # Dependencias y scripts de ejecución
```

---

## ⚙️ Instalación y Compilación

1. **Clonar el repositorio e instalar dependencias:**
   ```bash
   git clone <URL_DE_TU_REPOSITORIO>
   cd scraper-challenge
   npm install
   ```

2. **Compilar TypeScript:**
   ```bash
   npm run build
   ```

---

## 🚀 Ejecución del Scraper

### 1. Ejecución con el Sitio Principal (Poder Judicial - Requiere VPN a Perú)
```bash
npm start
```
*O bien:*
```bash
npx ts-node src/index.ts
```

### 2. Ejecución con el Sitio Alternativo (OEFA - Sin necesidad de VPN)
Para pruebas y desarrollo sin VPN:
```bash
npm start -- --use-alt
```

---

## 🐳 Simulación de S3 con Docker Compose & LocalStack

El proyecto incluye un entorno **Docker Compose con LocalStack** para simular un bucket de **Amazon S3** (`scraper-bucket`) localmente.

### 1. Iniciar el servicio LocalStack S3
```bash
docker compose up -d
```
*LocalStack creará automáticamente el bucket `s3://scraper-bucket` al iniciar.*

### 2. Ejecutar el scraper (subida automática de PDFs a S3)
```bash
npm start -- --use-alt
```
*Cada PDF descargado se guardará en la carpeta local `downloads/` y se subirá automáticamente a `s3://scraper-bucket/pdfs/`.*

### 3. Inspeccionar y Visualizar el contenido de S3

- **Listar los PDFs en S3:**
  ```bash
  npm run s3:ls
  ```
- **Sincronizar/Descargar los PDFs de S3 a la carpeta accesible `s3-downloads/`:**
  ```bash
  npm run s3:sync
  ```

---

## 📊 Archivos de Salida

Una vez completada la ejecución, los resultados se almacenarán automáticamente en:
- `output/documents.json`: Lista de metadatos extraídos de los documentos (incluye propiedad `s3Uri`).
- `output/failed_downloads.json`: Registro detallado de descargas fallidas (si las hubiera) para su posterior reintento.
- `downloads/`: Archivos PDF descargados localmente.
- `s3-downloads/`: Archivos PDF sincronizados desde el bucket S3 de LocalStack (vía `npm run s3:sync`).

