import type { AiRequestProvider } from './aiApi';
import type { HighlightColor, HighlightLocator } from './annotationsApi';
import { ApiError, apiFetch } from './api';
import type {
  StudioArtifactItem,
  StudioGenerateResponseDto,
  StudioToolKind,
  StudioToolOptions,
} from './studioApi';
import type { CardItem } from './studyApi';

const PROJECT_STUDIO_TIMEOUT_MS = 90_000;

export type ProjectColor = 'ink' | 'amber' | 'green' | 'blue' | 'pink';
export type ProjectAiScopeMode = 'project_sources' | 'project_highlights';

export interface ProjectSourceItem {
  documentId: string;
  title: string;
  author: string | null;
  language: string | null;
  originalFormat: string;
  renderKind: 'pdf' | 'ebook' | 'media';
  status: 'uploaded' | 'processing' | 'ready' | 'failed';
  pageCount: number | null;
  durationMs: number | null;
  hasCover: boolean;
  position: number;
  aiEnabled: boolean;
  readingProgress: number | null;
  addedAt: string;
  mediaSource?: 'youtube' | 'upload' | 'url' | string | null;
  youtubeVideoId?: string | null;
  transcriptStatus?: 'none' | 'pending' | 'ready' | 'failed' | string | null;
  transcriptSource?: string | null;
  groupedInProject?: boolean;
}

export interface ProjectItem {
  id: string;
  title: string;
  description: string | null;
  color: ProjectColor;
  lastActiveDocumentId: string | null;
  sourceCount: number;
  aiEnabledCount: number;
  sources: ProjectSourceItem[];
  createdAt: string;
  updatedAt: string;
  youtubePlaylistId?: string | null;
  groupedSourceCount?: number;
}

export interface ProjectHighlightItem {
  id: string;
  documentId: string;
  documentTitle: string;
  renderKind: 'pdf' | 'ebook' | 'media';
  color: HighlightColor;
  locator: HighlightLocator;
  quote: string;
  note?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNoteItem {
  id: string;
  documentId?: string | null;
  documentTitle?: string | null;
  projectId?: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectNotebookDto {
  projectId: string;
  highlights: ProjectHighlightItem[];
  cards: CardItem[];
  notes: ProjectNoteItem[];
}

export const PROJECTS_QUERY_KEY = ['study-projects'] as const;

export async function fetchProjectsApi(): Promise<ProjectItem[]> {
  const res = await apiFetch<ProjectItem[] | undefined>('/api/v1/projects');
  return Array.isArray(res) ? res : [];
}

export function fetchProjectApi(projectId: string): Promise<ProjectItem> {
  return apiFetch<ProjectItem>(`/api/v1/projects/${encodeURIComponent(projectId)}`);
}

export function createProjectApi(payload: {
  title: string;
  description?: string;
  color?: ProjectColor;
  documentIds?: string[];
}): Promise<ProjectItem> {
  return apiFetch<ProjectItem>('/api/v1/projects', {
    method: 'POST',
    json: payload,
  });
}

export function patchProjectApi(
  projectId: string,
  payload: {
    title?: string;
    description?: string;
    clearDescription?: boolean;
    color?: ProjectColor;
    lastActiveDocumentId?: string;
  }
): Promise<ProjectItem> {
  return apiFetch<ProjectItem>(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    json: payload,
  });
}

export function deleteProjectApi(
  projectId: string,
  options?: { deleteGroupedVideosWithoutStudyData?: boolean }
): Promise<void> {
  const qs = options?.deleteGroupedVideosWithoutStudyData
    ? '?deleteGroupedVideosWithoutStudyData=true'
    : '';
  return apiFetch<void>(`/api/v1/projects/${encodeURIComponent(projectId)}${qs}`, {
    method: 'DELETE',
  });
}

export function replaceProjectSourcesApi(
  projectId: string,
  documentIds: string[]
): Promise<ProjectItem> {
  return apiFetch<ProjectItem>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/sources`,
    {
      method: 'PUT',
      json: { documentIds },
    }
  );
}

export function patchProjectSourceApi(
  projectId: string,
  documentId: string,
  payload: {
    aiEnabled?: boolean;
    markActive?: boolean;
  }
): Promise<ProjectItem> {
  return apiFetch<ProjectItem>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(documentId)}`,
    {
      method: 'PATCH',
      json: payload,
    }
  );
}

export function batchPatchProjectSourcesAiApi(
  projectId: string,
  payload: {
    aiEnabled: boolean;
    documentIds?: string[];
    exclusive?: boolean;
  }
): Promise<ProjectItem> {
  return apiFetch<ProjectItem>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/sources/ai-enabled`,
    {
      method: 'PATCH',
      json: payload,
    }
  );
}

export async function fetchProjectNotebookApi(projectId: string): Promise<ProjectNotebookDto> {
  const res = await apiFetch<Partial<ProjectNotebookDto> | undefined>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/notebook`
  );
  return {
    projectId,
    highlights: Array.isArray(res?.highlights) ? res.highlights : [],
    cards: Array.isArray(res?.cards) ? res.cards : [],
    notes: Array.isArray(res?.notes) ? res.notes : [],
  };
}

export function createProjectNoteApi(
  projectId: string,
  body: string
): Promise<ProjectNoteItem> {
  return apiFetch<ProjectNoteItem>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/notes`,
    {
      method: 'POST',
      json: { body },
    }
  );
}

export function buildProjectMarkdownExportUrl(projectId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/export.md`;
}

export async function fetchProjectStudioArtifactsApi(
  projectId: string
): Promise<StudioArtifactItem[]> {
  const res = await apiFetch<StudioArtifactItem[] | undefined>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/studio/artifacts`
  );
  return Array.isArray(res) ? res : [];
}

export async function generateProjectStudioArtifactApi(
  projectId: string,
  payload: {
    kind: StudioToolKind;
    scopeMode: ProjectAiScopeMode;
    rangeLabel?: string;
    responseLanguage?: string;
    provider?: AiRequestProvider;
    model?: string;
    options?: StudioToolOptions;
  },
  signal?: AbortSignal
): Promise<StudioGenerateResponseDto> {
  const res = await apiFetch<StudioGenerateResponseDto | undefined>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/studio/generate`,
    {
      method: 'POST',
      json: payload,
      signal,
      timeoutMs: PROJECT_STUDIO_TIMEOUT_MS,
    }
  );
  if (
    !res ||
    typeof res !== 'object' ||
    typeof res.kind !== 'string' ||
    (payload.kind !== 'flashcards' && !res.artifact)
  ) {
    throw new ApiError(502, {
      code: 'invalid-studio-response',
      title: 'Risposta non valida',
      detail: 'Il server ha restituito una risposta non valida. Riprova tra qualche istante.',
    });
  }
  return res;
}

export function deleteProjectStudioArtifactApi(
  projectId: string,
  artifactId: string
): Promise<void> {
  return apiFetch<void>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/studio/artifacts/${encodeURIComponent(artifactId)}`,
    { method: 'DELETE' }
  );
}
