export const CATEGORY_COLORS: Record<string, string> = {
  'Ceremonia': '#E3B073',
  'Retrato novios': '#E58FA8',
  'Familia y grupos': '#6BB5D8',
  'Fiesta y baile': '#B78BE5',
  'Recepción y brindis': '#7CCBA2',
  'Detalles y decoración': '#E2896B',
  'Preparativos': '#C9C178',
}

export const SERIES_COLORS: Record<string, string> = {
  'A&A': '#E3B073',
  'BodaA&A': '#6BB5D8',
  'Familia': '#7CCBA2',
}

export const CLUSTER_COLORS = [
  '#E3B073',
  '#E58FA8',
  '#6BB5D8',
  '#B78BE5',
  '#7CCBA2',
  '#E2896B',
  '#C9C178',
  '#8C9FE8',
]

export function getCategoryColor(name: string): string {
  return CATEGORY_COLORS[name] ?? '#A69E94'
}

export function getSeriesColor(name: string): string {
  return SERIES_COLORS[name] ?? '#A69E94'
}

export function getClusterColor(cluster: number): string {
  return CLUSTER_COLORS[Math.abs(cluster) % CLUSTER_COLORS.length]
}
