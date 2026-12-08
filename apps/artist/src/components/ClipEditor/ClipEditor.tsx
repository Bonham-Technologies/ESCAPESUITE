import { useClipEditorActions } from './useClipEditorActions';
import { ClipEditorEmptyState } from './ClipEditorEmptyState';
import { ClipEditorHeader } from './ClipEditorHeader';
import { TextContentSection } from './TextContentSection';
import { ShapeSection } from './ShapeSection';
import { TransformSection } from './TransformSection';
import { BlendModeSection } from './BlendModeSection';
import { MaskSection } from './MaskSection';
import { CropSection } from './CropSection';
import { EffectsSection } from './EffectsSection';
import { AnimationSection } from './AnimationSection';
import { TransitionSection } from './TransitionSection';
import { SpeedSection } from './SpeedSection';
import { clipSpeed } from '../../store/clipSpeed';
import { ActionsSection } from './ActionsSection';
import type { ShowNotification } from '../../app/useNotification';
import styles from './ClipEditor.module.css';

interface ClipEditorProps {
  /** The editor's notice channel, for what a speed change leaves behind (ESCSUITE-521). */
  showNotification?: ShowNotification;
}

export function ClipEditor({ showNotification }: ClipEditorProps = {}) {
  const {
    selectedClip,
    scaleLocked,
    setScaleLocked,
    sourceVideo,
    track,
    trackLocked,
    isTextOverlay,
    isShapeOverlay,
    isRedaction,
    isOverlay,
    isAudio,
    isVideo,
    clipTypeLabel,
    clipPosition,
    frameWidth,
    keyframePanelOpen,
    sliderGesture,
    burstGesture,
    handleSplitAtPlayhead,
    handleDeleteClip,
    handleUnlinkClip,
    handleFindSilences,
    isLinked,
    handleSpeedChange,
    handleGoToClip,
    handleTransformChange,
    handleDuplicate,
    handleBlendModeChange,
    handleMaskChange,
    handleStrokeChange,
    handleCropChange,
    cropOnCanvas,
    handleCropOnCanvasToggle,
    zoomToRegionOpen,
    handleZoomToRegionToggle,
    handleBlurChange,
    handleTransitionTypeChange,
    handleTransitionDurationChange,
    handleAnimationInTypeChange,
    handleAnimationInDurationChange,
    handleAnimationInEasingChange,
    handleAnimationOutTypeChange,
    handleAnimationOutDurationChange,
    handleAnimationOutEasingChange,
    handleResetTransform,
    handleFitToCanvas,
    handleTextDataChange,
    handleShapeDataChange,
    handleAddText,
    handleAddShape,
    handleAddRedaction,
    handleConvertToRedaction,
    handleResetToDefaults,
    handleKeyframePanelToggle,
  } = useClipEditorActions(showNotification);

  // No clip selected - show add overlay options
  if (!selectedClip) {
    return (
      <div className={styles.container}>
        <ClipEditorEmptyState
          onAddText={handleAddText}
          onAddShape={handleAddShape}
          onAddRedaction={handleAddRedaction}
        />
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <ClipEditorHeader
        clipTypeLabel={clipTypeLabel}
        name={selectedClip.name}
        duration={selectedClip.duration}
        position={clipPosition}
        track={track}
        locked={trackLocked}
        onDelete={handleDeleteClip}
      />

      {/* Text Overlay Content Section */}
      {isTextOverlay && selectedClip.textData && (
        <TextContentSection
          textData={selectedClip.textData}
          onChange={handleTextDataChange}
          burstGesture={burstGesture}
          disabled={trackLocked}
        />
      )}

      {/* Shape Overlay Content Section */}
      {isShapeOverlay && selectedClip.shapeData && (
        <ShapeSection
          shapeData={selectedClip.shapeData}
          onChange={handleShapeDataChange}
          sliderGesture={sliderGesture}
          burstGesture={burstGesture}
          disabled={trackLocked}
          onConvertToRedaction={handleConvertToRedaction}
        />
      )}


      {/* Transform section - for all visual clips */}
      {!isAudio && (
        <TransformSection
          clip={selectedClip}
          isOverlay={isOverlay}
          isTextOverlay={isTextOverlay}
          isShapeOverlay={isShapeOverlay}
          scaleLocked={scaleLocked}
          onScaleLockedChange={setScaleLocked}
          hasSourceVideo={!!sourceVideo}
          onTransformChange={handleTransformChange}
          onTextDataChange={handleTextDataChange}
          onShapeDataChange={handleShapeDataChange}
          onFitToCanvas={handleFitToCanvas}
          onResetToDefaults={handleResetToDefaults}
          onReset={handleResetTransform}
          sliderGesture={sliderGesture}
          disabled={trackLocked}
          opacityLocked={isRedaction}
        />
      )}

      {/* Blend Mode section - for visual clips */}
      {!isAudio && !isOverlay && (
        <BlendModeSection
          value={selectedClip.blendMode}
          onChange={handleBlendModeChange}
          disabled={trackLocked}
        />
      )}

      {/* Mask & Stroke section - media clips only (ESCSUITE-65). Gated exactly
          as Blend Mode is: a text or shape overlay has no drawn box a mask
          could mean anything against. Added *after* Blend Mode and before
          Effects rather than anywhere else, because CollapsibleSection seeds its
          open/closed state positionally (see its doc comment) — moving an
          existing section would hand its state to a different one. */}
      {!isAudio && !isOverlay && (
        <MaskSection
          mask={selectedClip.mask}
          stroke={selectedClip.stroke}
          frameWidth={frameWidth}
          onMaskChange={handleMaskChange}
          onStrokeChange={handleStrokeChange}
          sliderGesture={sliderGesture}
          burstGesture={burstGesture}
          disabled={trackLocked}
        />
      )}

      {/* Crop section — media clips only (ESCSUITE-6). Gated exactly as Mask &
          Stroke is, and placed immediately after it: an overlay has no source
          frame for an inset to be a fraction of. A new slot whose condition is
          byte-identical to its neighbours' adds the same slot for every clip
          shape, so no existing section's positional open/closed state changes
          meaning — see CollapsibleSection's doc comment for why that matters. */}
      {!isAudio && !isOverlay && (
        <CropSection
          crop={selectedClip.crop}
          sourceWidth={sourceVideo?.width ?? 0}
          sourceHeight={sourceVideo?.height ?? 0}
          onCropChange={handleCropChange}
          cropOnCanvas={cropOnCanvas}
          onCropOnCanvasToggle={handleCropOnCanvasToggle}
          sliderGesture={sliderGesture}
          disabled={trackLocked}
        />
      )}

      {/* Effects section - for visual clips */}
      {!isAudio && !isOverlay && (
        <EffectsSection
          blur={selectedClip.effects?.blur ?? 0}
          onBlurChange={handleBlurChange}
          sliderGesture={sliderGesture}
          disabled={trackLocked}
        />
      )}

      {/* Animation section - for visual clips */}
      {!isAudio && (
        <AnimationSection
          animation={selectedClip.animation}
          clipDuration={selectedClip.duration}
          keyframePanelOpen={keyframePanelOpen}
          onKeyframePanelToggle={handleKeyframePanelToggle}
          onInTypeChange={handleAnimationInTypeChange}
          onInDurationChange={handleAnimationInDurationChange}
          onInEasingChange={handleAnimationInEasingChange}
          onOutTypeChange={handleAnimationOutTypeChange}
          onOutDurationChange={handleAnimationOutDurationChange}
          onOutEasingChange={handleAnimationOutEasingChange}
          sliderGesture={sliderGesture}
          disabled={trackLocked}
          redaction={isRedaction}
        />
      )}

      {/* Transition section - for all clips */}
      {!isOverlay && (
        <TransitionSection
          transition={selectedClip.transition}
          clipDuration={selectedClip.duration}
          onTypeChange={handleTransitionTypeChange}
          onDurationChange={handleTransitionDurationChange}
          sliderGesture={sliderGesture}
          disabled={trackLocked}
        />
      )}

      {/* Speed section — video and audio clips (ESCSUITE-471): an overlay
          or an image has no source timeline to play faster. A new slot of
          its own after Transition, so no existing section's positional
          open/closed state changes meaning (CollapsibleSection). */}
      {(isVideo || isAudio) && (
        <SpeedSection
          clipId={selectedClip.id}
          speed={clipSpeed(selectedClip)}
          onSpeedChange={handleSpeedChange}
          linked={isLinked}
          hasPicture={isVideo}
          disabled={trackLocked}
        />
      )}

      <ActionsSection
        isVideo={isVideo}
        isAudio={isAudio}
        clipPosition={clipPosition}
        clipDuration={selectedClip.duration}
        onGoToClip={handleGoToClip}
        onDuplicate={handleDuplicate}
        onSplit={handleSplitAtPlayhead}
        onUnlink={handleUnlinkClip}
        onFindSilences={handleFindSilences}
        // A video clip only (ESCSUITE-475): an image has no motion to zoom
        // through, and an overlay or audio clip has no picture to zoom into.
        onZoomToRegion={isVideo && sourceVideo ? handleZoomToRegionToggle : undefined}
        zoomToRegionOpen={zoomToRegionOpen}
        disabled={trackLocked}
      />
    </div>
  );
}
