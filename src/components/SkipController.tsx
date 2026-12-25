/* eslint-disable @typescript-eslint/no-explicit-any */
'use client';

import {
  getEndingBatchTimeValues,
  MIN_DEFAULT_SKIP_DURATION_SECONDS,
} from './skip/skipConfigUtils';
import { SkipSegmentsPanel } from './skip/SkipSegmentsPanel';
import { SkipSettingsDialog } from './skip/SkipSettingsDialog';
import { useDraggablePanel } from './skip/useDraggablePanel';
import { useSkipConfig } from './skip/useSkipConfig';
import { useSkipPlayback } from './skip/useSkipPlayback';

export { getEndingBatchTimeValues, MIN_DEFAULT_SKIP_DURATION_SECONDS };

interface SkipControllerProps {
  source: string;
  id: string;
  title: string;
  episodeIndex?: number;
  artPlayerRef: React.MutableRefObject<any>;
  /** 播放器实例版本号：换源重建 Artplayer 时递增，确保监听绑到新实例 */
  playerInstanceId?: number;
  duration?: number;
  isSettingMode?: boolean;
  onSettingModeChange?: (isOpen: boolean) => void;
  onNextEpisode?: () => void;
}

export default function SkipController({
  source,
  id,
  title,
  episodeIndex = 0,
  artPlayerRef,
  playerInstanceId = 0,
  duration = 0,
  isSettingMode = false,
  onSettingModeChange,
  onNextEpisode,
}: SkipControllerProps) {
  const { position, isDragging, panelRef, handleMouseDown, handleTouchStart } =
    useDraggablePanel('skipControllerPosition', () => ({
      x: 16,
      y: window.innerHeight - 200,
    }));

  const {
    skipConfigLoaded,
    skipConfig,
    batchSettings,
    setBatchSettings,
    newSegment,
    setNewSegment,
    isAdvancedSettingsOpen,
    setIsAdvancedSettingsOpen,
    actualSegments,
    markCurrentAsOpeningEnd,
    markCurrentAsEndingStart,
    handleSaveSegment,
    handleSaveBatchSettings,
    handleDeleteSegment,
    handleCloseDialog,
  } = useSkipConfig({
    source,
    id,
    title,
    duration,
    artPlayerRef,
    isSettingMode,
    onSettingModeChange,
  });

  const { showSkipButton, currentSkipSegment, handleSkip } = useSkipPlayback({
    source,
    id,
    episodeIndex,
    artPlayerRef,
    playerInstanceId,
    duration,
    skipConfigLoaded,
    skipConfig,
    batchSettings,
    onNextEpisode,
  });

  return (
    <div className='skip-controller'>
      {/* 跳过按钮 - 爱奇艺式小胶囊，播放器内左上角 */}
      {showSkipButton && currentSkipSegment && (
        <button
          onClick={handleSkip}
          className='absolute top-4 left-4 z-[9999] flex items-center gap-1 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white animate-fade-in'
        >
          {currentSkipSegment.type === 'opening'
            ? '跳过片头'
            : onNextEpisode
              ? '下一集'
              : '跳过片尾'}
          <span aria-hidden='true'>▸</span>
        </button>
      )}

      {/* 设置模式面板 - 增强版批量设置 */}
      {isSettingMode && (
        <SkipSettingsDialog
          batchSettings={batchSettings}
          setBatchSettings={setBatchSettings}
          newSegment={newSegment}
          setNewSegment={setNewSegment}
          isAdvancedSettingsOpen={isAdvancedSettingsOpen}
          onToggleAdvancedSettings={() =>
            setIsAdvancedSettingsOpen(!isAdvancedSettingsOpen)
          }
          onClose={handleCloseDialog}
          onMarkOpeningEnd={markCurrentAsOpeningEnd}
          onMarkEndingStart={markCurrentAsEndingStart}
          onSaveBatchSettings={handleSaveBatchSettings}
          onSaveSegment={handleSaveSegment}
        />
      )}

      {/* 管理已有片段 - 优化为可拖动 */}
      {actualSegments.length > 0 && !isSettingMode && (
        <SkipSegmentsPanel
          segments={actualSegments}
          onDeleteSegment={handleDeleteSegment}
          onOpenSettings={() => onSettingModeChange?.(true)}
          panelRef={panelRef}
          position={position}
          isDragging={isDragging}
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
        />
      )}

      <style jsx>{`
        @keyframes fade-in {
          from {
            opacity: 0;
            transform: translateY(-10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .animate-fade-in {
          animation: fade-in 0.3s ease-out;
        }
      `}</style>
    </div>
  );
}
