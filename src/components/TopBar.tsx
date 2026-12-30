import React, {useState} from 'react';
import {
  Download,
  Eraser,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Save,
  Settings,
  Upload,
} from 'lucide-react';
import type {ViewMode} from '../types/geoarch';

interface TopBarProps {
  projectName: string;
  viewMode: ViewMode;
  leftOpen: boolean;
  rightOpen: boolean;
  hasUnsavedChanges: boolean;
  onRenameProject: (name: string) => void;
  onNewProject: () => void;
  onClearProject: () => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
  onOpenImport: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  projectName,
  viewMode,
  leftOpen,
  rightOpen,
  hasUnsavedChanges,
  onRenameProject,
  onNewProject,
  onClearProject,
  onOpenProject,
  onSaveProject,
  onOpenImport,
  onOpenExport,
  onOpenSettings,
  onOpenHelp,
  onChangeViewMode,
  onToggleLeft,
  onToggleRight,
}) => {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(projectName);

  const commitName = () => {
    const clean = draftName.trim();
    if (clean) onRenameProject(clean);
    else setDraftName(projectName);
    setEditingName(false);
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-3 text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      {/* Zona 1: Marca e Painel Esquerdo */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleLeft}
          title={leftOpen ? 'Recolher painel esquerdo' : 'Expandir painel esquerdo'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {leftOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {/* Logotipo vetorial GeoVix (prisma 3D urbano + malha geoespacial) */}
          <svg
            width="26"
            height="26"
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect width="32" height="32" rx="7" className="fill-slate-900 dark:fill-slate-800" />
            <path
              d="M16 5.5L25.5 10.75V21.25L16 26.5L6.5 21.25V10.75L16 5.5Z"
              className="fill-teal-700 stroke-teal-300"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M16 5.5V16M16 16L25.5 10.75M16 16L6.5 10.75M16 16V26.5"
              className="stroke-teal-100"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
            <circle cx="16" cy="16" r="2" className="fill-white" />
          </svg>
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
              GeoVix
            </span>
            <span className="hidden md:inline font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              GIS 3D
            </span>
          </div>
        </div>

        <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>

        {editingName ? (
          <input
            type="text"
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setDraftName(projectName);
                setEditingName(false);
              }
            }}
            className="hidden sm:block w-48 rounded border border-teal-500 bg-white px-2 py-0.5 text-xs font-medium text-slate-900 focus:outline-none dark:bg-slate-800 dark:text-white"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraftName(projectName);
              setEditingName(true);
            }}
            title="Clique para renomear o projeto"
            className="hidden sm:flex items-center gap-1.5 truncate max-w-52 rounded px-1.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="truncate">{projectName}</span>
            {hasUnsavedChanges && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400" title="Alterações não salvas">
                *
              </span>
            )}
          </button>
        )}
      </div>

      {/* Zona 2: Ações de Projeto, Dados e Configurações */}
      <nav className="flex items-center gap-1 overflow-x-auto">
        <button
          type="button"
          onClick={onNewProject}
          title="Criar novo projeto"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Novo</span>
        </button>

        <button
          type="button"
          onClick={onClearProject}
          title="Limpar todas as camadas, desenhos e Área de Estudo do projeto atual"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-red-950/40 dark:hover:text-red-300"
        >
          <Eraser className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Limpar Projeto</span>
        </button>

        <button
          type="button"
          onClick={onOpenProject}
          title="Abrir projeto salvo"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Abrir</span>
        </button>

        <button
          type="button"
          onClick={onSaveProject}
          title="Salvar projeto localmente (IndexedDB)"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Save className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Salvar</span>
        </button>

        <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0" />

        <button
          type="button"
          onClick={onOpenImport}
          title="Importar GeoJSON, KML, KMZ, GPX ou conectar serviços"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Upload className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Importar</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          title="Exportar mapa (PNG), feições (GeoJSON) ou tabela (CSV)"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Exportar</span>
        </button>

        <div className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0" />

        <button
          type="button"
          onClick={onOpenSettings}
          title="Configurações do sistema e referências espaciais"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Settings className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Configurações</span>
        </button>

        <button
          type="button"
          onClick={onOpenHelp}
          title="Manual rápido e informações da plataforma"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Ajuda</span>
        </button>
      </nav>

      {/* Zona 3: Alternância 2D / 3D e Painel Direito */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          role="group"
          aria-label="Modo de visualização"
          className="flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
        >
          <button
            type="button"
            onClick={() => onChangeViewMode('2D')}
            className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              viewMode === '2D'
                ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            2D
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('3D')}
            className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              viewMode === '3D'
                ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            3D
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('3D-EXPLODED')}
            className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              viewMode === '3D-EXPLODED'
                ? 'bg-white text-teal-700 shadow-xs dark:bg-slate-700 dark:text-teal-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            3D EXPLODIDO
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleRight}
          title={rightOpen ? 'Recolher painel direito' : 'Expandir painel direito'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
};
