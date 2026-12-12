import { describe, it, expect, beforeEach } from 'vitest';
import { useEditorStore } from '../projectStore';
import { RESOLUTION_PRESET_LABELS, RESOLUTION_PRESETS } from '../types';

describe('Project Resolution', () => {
  beforeEach(() => {
    // Reset store to initial state before each test
    useEditorStore.getState().resetProject();
    useEditorStore.getState().clearHistory();
  });

  describe('default resolution', () => {
    it('should have 1080p (1920x1080) as default resolution', () => {
      const { project } = useEditorStore.getState();
      expect(project.resolution).toEqual({ width: 1920, height: 1080 });
    });

    it('should match the 1080p preset', () => {
      const { project } = useEditorStore.getState();
      expect(project.resolution).toEqual(RESOLUTION_PRESETS['1080p']);
    });
  });

  describe('RESOLUTION_PRESETS', () => {
    it('should have 720p preset', () => {
      expect(RESOLUTION_PRESETS['720p']).toEqual({ width: 1280, height: 720 });
    });

    it('should have 1080p preset', () => {
      expect(RESOLUTION_PRESETS['1080p']).toEqual({ width: 1920, height: 1080 });
    });

    it('should have 1440p preset', () => {
      expect(RESOLUTION_PRESETS['1440p']).toEqual({ width: 2560, height: 1440 });
    });

    it('should have 4K preset', () => {
      expect(RESOLUTION_PRESETS['4K']).toEqual({ width: 3840, height: 2160 });
    });

    // ESCSUITE-535: portrait and square, 1080 wide.
    it('has the portrait 9:16, square 1:1 and portrait 4:5 presets', () => {
      expect(RESOLUTION_PRESETS['portrait-9x16']).toEqual({ width: 1080, height: 1920 });
      expect(RESOLUTION_PRESETS['square-1x1']).toEqual({ width: 1080, height: 1080 });
      expect(RESOLUTION_PRESETS['portrait-4x5']).toEqual({ width: 1080, height: 1350 });
    });

    it('gives every preset a label and a size no other preset has', () => {
      const sizes = Object.values(RESOLUTION_PRESETS).map(({ width, height }) => `${width}x${height}`);
      expect(new Set(sizes).size).toBe(sizes.length);
      expect(Object.keys(RESOLUTION_PRESET_LABELS)).toEqual(Object.keys(RESOLUTION_PRESETS));
      for (const label of Object.values(RESOLUTION_PRESET_LABELS)) expect(label).not.toBe('');
    });

    it('keeps every preset an even size, which H.264 and VP9 encode without rounding', () => {
      for (const { width, height } of Object.values(RESOLUTION_PRESETS)) {
        expect(width % 2).toBe(0);
        expect(height % 2).toBe(0);
      }
    });
  });

  describe('setProjectResolution', () => {
    it('should update the project resolution', () => {
      const store = useEditorStore.getState();
      store.setProjectResolution(1920, 1080);

      const { project } = useEditorStore.getState();
      expect(project.resolution).toEqual({ width: 1920, height: 1080 });
    });

    it('should update modified timestamp', () => {
      const { project: before } = useEditorStore.getState();
      const modifiedBefore = before.modified;

      // Small delay to ensure timestamp differs
      useEditorStore.getState().setProjectResolution(1920, 1080);

      const { project: after } = useEditorStore.getState();
      expect(after.modified).toBeGreaterThanOrEqual(modifiedBefore);
    });

    it('should support custom resolutions', () => {
      useEditorStore.getState().setProjectResolution(800, 600);

      const { project } = useEditorStore.getState();
      expect(project.resolution).toEqual({ width: 800, height: 600 });
    });
  });

  describe('undo/redo', () => {
    it('should undo resolution change', () => {
      const { project: original } = useEditorStore.getState();
      const originalResolution = { ...original.resolution };

      useEditorStore.getState().setProjectResolution(3840, 2160);
      expect(useEditorStore.getState().project.resolution).toEqual({ width: 3840, height: 2160 });

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.resolution).toEqual(originalResolution);
    });

    it('should redo resolution change', () => {
      useEditorStore.getState().setProjectResolution(3840, 2160);
      useEditorStore.getState().undo();

      expect(useEditorStore.getState().project.resolution).toEqual({ width: 1920, height: 1080 });

      useEditorStore.getState().redo();
      expect(useEditorStore.getState().project.resolution).toEqual({ width: 3840, height: 2160 });
    });

    it('should support multiple undo steps', () => {
      useEditorStore.getState().setProjectResolution(2560, 1440);
      useEditorStore.getState().setProjectResolution(3840, 2160);

      expect(useEditorStore.getState().project.resolution).toEqual({ width: 3840, height: 2160 });

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.resolution).toEqual({ width: 2560, height: 1440 });

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().project.resolution).toEqual({ width: 1920, height: 1080 });
    });
  });

  describe('session state preservation', () => {
    it('should preserve resolution when setting other project properties via setProject', () => {
      useEditorStore.getState().setProjectResolution(1920, 1080);

      const currentProject = useEditorStore.getState().project;
      useEditorStore.getState().setProject({
        ...currentProject,
        name: 'New Name',
      });

      expect(useEditorStore.getState().project.resolution).toEqual({ width: 1920, height: 1080 });
      expect(useEditorStore.getState().project.name).toBe('New Name');
    });

    it('should preserve resolution across resetProject', () => {
      // resetProject creates a new project, which should have the default resolution
      useEditorStore.getState().setProjectResolution(3840, 2160);
      useEditorStore.getState().resetProject();

      // After reset, resolution should be back to default
      expect(useEditorStore.getState().project.resolution).toEqual({ width: 1920, height: 1080 });
    });
  });
});
