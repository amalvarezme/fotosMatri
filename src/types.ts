export interface PhotoItem {
  id: string;
  name: string;
  series: string;
  x: number;
  y: number;
  cluster: number;
  fineCluster: number;
  category: string;
  selected: boolean;
  pickRank: number | null;
  score: number;
  sharpness: number;
  faces: number;
  aspect: number;
  thumb: string;
  previewUrl: string;
  driveUrl: string;
  capturedAt?: string | null;
}

export interface CountEntry {
  name: string;
  count: number;
}

export interface DatasetPayload {
  title: string;
  subtitle: string;
  folderUrl: string;
  generatedAt: string;
  total: number;
  defaultSelectedCount: number;
  series: CountEntry[];
  categories: CountEntry[];
  photos: PhotoItem[];
}

export type ColorMode = 'category' | 'series' | 'cluster';
export type ViewMode = 'umap' | 'reel' | 'selected' | 'all';
