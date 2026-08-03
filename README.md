# Scraper Challenge

Scraper en TypeScript para extracción de documentos y descarga de PDFs.

## Características
- Navegación y extracción de datos (sin automatización de navegador).
- Descarga de PDFs con reintentos (backoff exponencial).
- Soporte para S3 (vía LocalStack).
- **Checkpointing:** El scraper guarda su estado en `output/state.json` y puede reanudar desde la última página procesada.

## Instalación
```bash
npm install
```

## Ejecución

### Local
```bash
npm start -- --max-pages=N
```

### Docker (Recomendado)
Para ejecutar el scraper junto con LocalStack:
```bash
docker-compose up --build
```

## Estructura de archivos
- `output/`: Contiene `documents.json`, `failed_downloads.json` y `state.json`.
- `downloads/`: PDFs descargados localmente.
