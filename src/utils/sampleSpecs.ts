import type { FileKind } from '../types';

export interface SampleSpec {
  id: string;
  name: string;
  kind: FileKind;
  subtitle: string;
  featured?: boolean;
}

export const SAMPLE_SPECS: SampleSpec[] = [
  { id: 'csv', name: 'sales.csv', kind: 'csv', subtitle: '120 rows' },
  { id: 'xlsx', name: 'budget.xlsx', kind: 'xlsx', subtitle: '2 sheets' },
  { id: 'pdf', name: 'sample.pdf', kind: 'pdf', subtitle: '1-page PDF' },
  { id: 'docx', name: 'report.docx', kind: 'docx', subtitle: 'Word layout' },
  { id: 'pptx', name: 'slides.pptx', kind: 'pptx', subtitle: '3 slides' },
  { id: 'json', name: 'config.json', kind: 'json', subtitle: 'Nested config' },
  { id: 'md', name: 'guide.md', kind: 'markdown', subtitle: 'GFM & math' },
  { id: 'log', name: 'gateway.log', kind: 'log', subtitle: 'Levels & traces' },
  { id: 'notebook', name: 'notebook.ipynb', kind: 'notebook', subtitle: 'Jupyter cells', featured: false },
  { id: 'xmind', name: 'mindmap.xmind', kind: 'xmind', subtitle: 'Topic tree', featured: false },
  { id: 'stl', name: 'cube.stl', kind: 'model3d', subtitle: '3D mesh', featured: false },
  { id: 'srt', name: 'captions.srt', kind: 'subtitle', subtitle: 'Timecoded cues', featured: false },
  { id: 'har', name: 'network.har', kind: 'har', subtitle: 'HTTP waterfall', featured: false },
];
