# Boda Angie & Andrés — Explorador UMAP

Aplicación web interactiva en React + Vite para explorar las **882 fotografías** del matrimonio en una proyección **2D tipo UMAP** (embeddings visuales **OpenCLIP ViT-B-32**), con miniaturas superpuestas sobre su posición y una selección inicial curada de **60 fotos representativas**.

## Características

- **Mapa UMAP interactivo (Canvas 2D):** zoom y paneo fluidos, puntos coloreados por **categoría (IA)**, **serie/cámara** o **cluster visual**, y miniaturas superpuestas de las fotos más relevantes.
- **Curaduría de 60 fotos:** propuesta inicial generada con `K-Means (k=60)` combinando centralidad en cada cluster, nitidez (Laplaciano), exposición, contraste y presencia de retratos/personas (CLIP zero-shot).
- **Edición persistente:** agrega o quita fotos desde el mapa, las grillas o el visor (*lightbox*); los cambios se guardan en `localStorage`.
- **Exportación:** descarga la lista de fotos elegidas en **CSV** o **JSON** con enlaces directos a cada original en Google Drive.
- **Sitio ultraliviano (~11 MB):** usa miniaturas WebP optimizadas para GitHub Pages y carga la vista previa en alta resolución bajo demanda desde Drive.

## Regenerar datos (opcional)

```bash
uv run --with gdown --with requests --with pillow python3 scripts/fetch_thumbs.py
uv run --with open-clip-torch --with torch --with torchvision --with pillow --with numpy --with scikit-learn --with umap-learn python3 scripts/compute_umap.py
```

## Desarrollo local

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```
