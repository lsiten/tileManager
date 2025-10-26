import { UniversalTileRenderer } from './renderer/UniversalTileRenderer';
import { ImageListContentProvider } from './content/ImageListContentProvider';
import { PerformanceMonitor } from './performance/PerformanceMonitor';
import { EnhancedAnnotationManager } from './annotations/EnhancedAnnotationManager';
import { MarkerAnnotationRenderer } from './annotations/renderers/MarkerAnnotationRenderer';

const canvas = document.getElementById('glcanvas') as HTMLCanvasElement;
const renderer = new UniversalTileRenderer(canvas, {
  tileSize: 256,
  zoomSpeed: 0.12,
  enableInertia: true,
  cacheSize: 400,
  // annotationPickTolerance: 12, // removed, managed by EnhancedAnnotationManager
});

// External managers: annotations & performance monitor
const annotationManager = new EnhancedAnnotationManager(renderer.getGL(), { annotationPickTolerance: 12 });
annotationManager.registerAnnotationType('marker', new MarkerAnnotationRenderer(), { interactive: true });

const perfMonitor = new PerformanceMonitor(window as any);

const imageProvider = new ImageListContentProvider({ spacing: 20 });
renderer.registerContentProvider('images', imageProvider);

// Generate 2000 images
const baseUrl = 'https://picsum.photos';
const widths = [512];
const heights = [320, 280, 360, 300];
const imageUrls: string[] = [];
for (let i = 0; i < 2000; i++) {
  const w = widths[i % widths.length];
  const h = heights[i % heights.length];
  imageUrls.push(`${baseUrl}/${w}/${h}?random=${i}`);
}

imageProvider.setImages(imageUrls);

// Estimate content bounds: known width and sum of heights + spacing
const estimatedWidth = widths[0];
const spacing = 20;
const topPadding = 20;
const bottomPadding = 20;
const contentTop = topPadding;
const totalHeight = heights.reduce((acc, h) => acc + h, 0) * Math.floor(2000 / heights.length) + heights.slice(0, 2000 % heights.length).reduce((a, b) => a + b, 0);
const contentBottom = topPadding + totalHeight + spacing * (2000 - 1) + bottomPadding;

renderer.setContentType('images', { bounds: { minX: 0, minY: contentTop, maxX: estimatedWidth, maxY: contentBottom } }, { clearAnnotations: true });

// Default view: first image fills 80% of viewport width, top aligned, horizontally centered
{
  const vInit = renderer.getViewState();
  const canvasW = vInit.canvasSize.width;
  const canvasH = vInit.canvasSize.height;
  const occupancy = 0.8;
  const desiredZoom = Math.max(0.05, (occupancy * canvasW) / estimatedWidth);
  renderer.setZoom(desiredZoom);
  const halfH = canvasH / (2 * desiredZoom);
  renderer.setCenter({ x: estimatedWidth / 2, y: contentTop + halfH });
}

// Fit to content bounds
renderer.fitToBounds({ minX: 0, minY: contentTop, maxX: estimatedWidth, maxY: contentBottom }, 20, 'width', 'top');

// Initial annotations (external)
annotationManager.addAnnotations([
  { type: 'marker', position: { x: 50, y: 50 }, style: { size: 12 } },
  { type: 'marker', position: { x: 200, y: 150 }, style: { size: 12 } },
]);

// UI bindings
const zoomIndicator = document.getElementById('zoom-indicator') as HTMLDivElement;
const btnToggleAnnot = document.getElementById('btn-toggle-annot') as HTMLButtonElement;
const btnAddMarker = document.getElementById('btn-add-marker') as HTMLButtonElement;
const btnClearMarkers = document.getElementById('btn-clear-markers') as HTMLButtonElement;
const btnDeleteSelected = document.getElementById('btn-delete-selected') as HTMLButtonElement;
const btnZoomIn = document.getElementById('btn-zoom-in') as HTMLButtonElement;
const btnZoomOut = document.getElementById('btn-zoom-out') as HTMLButtonElement;

let annotMode = false;
btnToggleAnnot.onclick = () => {
  annotMode = !annotMode;
  renderer.setAnnotationMode(annotMode);
  btnToggleAnnot.textContent = annotMode ? 'Annotation: ON' : 'Annotation: OFF';
};

btnAddMarker.onclick = () => {
  const v = renderer.getViewState();
  const pos = { x: v.center.x, y: v.center.y };
  annotationManager.addAnnotation('marker', pos, {}, { size: 12 });
};

btnClearMarkers.onclick = () => {
  annotationManager.clear();
};

btnDeleteSelected.onclick = () => {
  annotationManager.deleteSelected();
};

// Zoom buttons
const ZOOM_STEP = 1.15;
btnZoomIn.onclick = () => {
  const v = renderer.getViewState();
  renderer.setZoom(v.zoom * ZOOM_STEP);
};
btnZoomOut.onclick = () => {
  const v = renderer.getViewState();
  renderer.setZoom(v.zoom / ZOOM_STEP);
};

// View state updates: update UI and external managers
renderer.on('viewstatechanged', (v) => {
  zoomIndicator.textContent = `缩放: ${(v.zoom * 100).toFixed(0)}%`;
  annotationManager.updateViewState(v);
});

// Canvas click: place marker when annotation mode enabled
renderer.on('canvasclick', ({ event, world }) => {
  if (!annotMode) return;
  annotationManager.addAnnotation('marker', { x: world.x, y: world.y }, {}, { size: 12 });
});

// Hover passthrough for interactive annotations
renderer.on('canvashover', ({ event }) => {
  const rect = canvas.getBoundingClientRect();
  const sx = (event.clientX - rect.left) * devicePixelRatio;
  const sy = (event.clientY - rect.top) * devicePixelRatio;
  const v = renderer.getViewState();
  annotationManager.handleHover(sx, sy, v);
});

let lastTilesCount = 0;
// After each render frame: render annotations and monitor FPS externally
renderer.on('framerendered', ({ timestamp, tilesCount }) => {
  lastTilesCount = tilesCount;
  const v = renderer.getViewState();
  annotationManager.renderAnnotations(v);
  
});


const startPerformanceMonitor = () => {
  const timestamp = performance.now();
  perfMonitor.endFrame(timestamp);
  perfMonitor.setInfo(`FPS: ${perfMonitor.getFPS()} | Tiles: ${lastTilesCount}`);
  requestAnimationFrame(startPerformanceMonitor);
};
startPerformanceMonitor();