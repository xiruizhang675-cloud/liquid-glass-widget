import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Settings2, X } from 'lucide-react';
import {
  fetchAppConfig,
  pushGlassParams,
  pushGlassShapes,
  resizeStageWindow,
  startWindowDrag,
  subscribeGlassEvents,
  triggerRipple,
} from '../core/glassBridge';
import type { SdfShape } from '../core/glassTypes';
import { useAppStore } from '../core/appStore';
import { widgetRegistry } from '../core/widgetRegistry';
import { GlassSettingsDrawer } from './GlassSettingsDrawer';

interface SpringValue {
  current: number;
  target: number;
  velocity: number;
}

function stepSpring(s: SpringValue, dt: number, stiffness = 260, damping = 22): boolean {
  const force = (s.target - s.current) * stiffness;
  const damper = -s.velocity * damping;
  s.velocity += (force + damper) * dt;
  s.current += s.velocity * dt;
  const settled = Math.abs(s.target - s.current) < 0.02 && Math.abs(s.velocity) < 0.02;
  if (settled) {
    s.current = s.target;
    s.velocity = 0;
  }
  return !settled;
}

const PAD_X = 34;
const PAD_TOP = 26;
const PAD_BOTTOM = 38;
const DRAWER_WIDTH = 560;
const ORB_GAP = 16; // Clean detached gap between player body and settings orb
const RIGHT_TRIGGER_THRESHOLD_PX = 68; // Right-edge hover zone width inside player card
const ORB_HIDE_DELAY_MS = 280; // Graceful delay so moving pointer never loses the orb

export const LiquidIslandHost: React.FC = () => {
  const {
    hydrated,
    glass,
    viewMode,
    activeWidget,
    settingsOpen,
    advancedSlidersOpen,
    stats,
    hydrate,
    setEngineMode,
    setGlassField,
    setViewMode,
    cycleViewMode,
    toggleSettingsOpen,
    setSettingsOpen,
    setStats,
    saveNow,
  } = useAppStore();

  const [isPressed, setIsPressed] = useState(false);
  const [orbHoveredOrTriggered, setOrbHoveredOrTriggered] = useState(false);

  const orbVisible = orbHoveredOrTriggered || settingsOpen;

  const mainRef = useRef<HTMLDivElement>(null);
  const satRef = useRef<HTMLDivElement>(null);
  const safeBridgeRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  // Hover safe-zone tracking refs (avoids React state flicker across bridge/orb boundaries)
  const inRightTriggerRef = useRef(false);
  const inSafeBridgeRef = useRef(false);
  const inOrbRef = useRef(false);
  const hideOrbTimerRef = useRef<number | null>(null);

  const plugin = widgetRegistry.get(activeWidget) ?? widgetRegistry.get('music-player')!;
  const targetLayout = plugin.getLayout(viewMode);
  // In compact pill mode, match the capsule height 1:1 (64px) for flush top-to-bottom symmetry
  const targetOrbSize = viewMode === 'compact' ? targetLayout.height : 54;
  const targetDrawerH = settingsOpen ? (advancedSlidersOpen ? 294 : 186) : 0;

  const springs = useRef({
    mainW: { current: targetLayout.width, target: targetLayout.width, velocity: 0 },
    mainH: { current: targetLayout.height, target: targetLayout.height, velocity: 0 },
    mainR: { current: targetLayout.radius, target: targetLayout.radius, velocity: 0 },
    mainScale: { current: 1.0, target: 1.0, velocity: 0 },
    // Settings Orb reveal progress: 0 = hidden, 1 = popped out cleanly detached
    orbProgress: { current: 0, target: 0, velocity: 0 },
    orbSize: { current: targetOrbSize, target: targetOrbSize, velocity: 0 },
    orbElev: { current: 1.08, target: 1.08, velocity: 0 },
    drawerH: { current: 0, target: 0, velocity: 0 },
  });

  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 540, h: 236 });
  const shrinkTimerRef = useRef<number | null>(null);
  const latestShapesRef = useRef<SdfShape[]>([]);
  const glassModeRef = useRef(glass.mode);
  glassModeRef.current = glass.mode;

  const cancelHideTimer = useCallback(() => {
    if (hideOrbTimerRef.current !== null) {
      window.clearTimeout(hideOrbTimerRef.current);
      hideOrbTimerRef.current = null;
    }
  }, []);

  const revealOrb = useCallback(() => {
    cancelHideTimer();
    setOrbHoveredOrTriggered(true);
  }, [cancelHideTimer]);

  const scheduleHideOrbIfOutside = useCallback(() => {
    cancelHideTimer();
    if (inRightTriggerRef.current || inSafeBridgeRef.current || inOrbRef.current) {
      return;
    }
    hideOrbTimerRef.current = window.setTimeout(() => {
      hideOrbTimerRef.current = null;
      if (!inRightTriggerRef.current && !inSafeBridgeRef.current && !inOrbRef.current) {
        setOrbHoveredOrTriggered(false);
      }
    }, ORB_HIDE_DELAY_MS);
  }, [cancelHideTimer]);

  useEffect(() => {
    return () => cancelHideTimer();
  }, [cancelHideTimer]);

  // 1. Hydrate persisted config on startup & subscribe to Rust telemetry/tray events
  useEffect(() => {
    let alive = true;
    void fetchAppConfig().then((cfg) => {
      if (!alive) return;
      hydrate(cfg);
    });

    const unsubPromise = subscribeGlassEvents({
      onStats: (s) => {
        if (alive) setStats(s);
      },
      onModeChanged: (mode) => {
        if (alive) setEngineMode(mode);
      },
      onScreenshotChanged: (enabled) => {
        if (alive) setGlassField('screenshotMode', enabled);
      },
      onToggleSettings: (open) => {
        if (alive) setSettingsOpen(open);
      },
    });

    return () => {
      alive = false;
      void unsubPromise.then((u) => u());
    };
  }, [hydrate, setEngineMode, setGlassField, setSettingsOpen, setStats]);

  // 2. Drive spring targets + adaptive tight window stage sizing
  // Note: Always reserve the clean right-side pop-out lane (ORB_GAP + targetOrbSize) so
  // hovering to reveal the Settings Orb pops out at 120fps with ZERO window resize jitter!
  useEffect(() => {
    if (!hydrated) return;

    const sp = springs.current;
    sp.mainW.target = targetLayout.width;
    sp.mainH.target = targetLayout.height;
    sp.mainR.target = targetLayout.radius;
    sp.orbSize.target = targetOrbSize;
    sp.orbProgress.target = orbVisible ? 1 : 0;
    sp.drawerH.target = targetDrawerH;

    const islandRight = PAD_X + targetLayout.width + ORB_GAP + targetOrbSize + PAD_X;
    const drawerRight = settingsOpen ? PAD_X + DRAWER_WIDTH + PAD_X : 0;
    const reqW = Math.ceil(Math.max(islandRight, drawerRight));

    const drawerTotalH = settingsOpen ? 16 + targetDrawerH : 0;
    const reqH = Math.ceil(PAD_TOP + targetLayout.height + drawerTotalH + PAD_BOTTOM);

    const cur = stageSizeRef.current;
    const needsGrow = reqW > cur.w || reqH > cur.h;
    const needsShrink = reqW < cur.w || reqH < cur.h;

    if (shrinkTimerRef.current !== null) {
      window.clearTimeout(shrinkTimerRef.current);
      shrinkTimerRef.current = null;
    }

    if (needsGrow) {
      const nextW = Math.max(cur.w, reqW);
      const nextH = Math.max(cur.h, reqH);
      stageSizeRef.current = { w: nextW, h: nextH };
      void resizeStageWindow(nextW, nextH);
    }

    if (needsShrink || (needsGrow && (reqW < Math.max(cur.w, reqW) || reqH < Math.max(cur.h, reqH)))) {
      shrinkTimerRef.current = window.setTimeout(() => {
        shrinkTimerRef.current = null;
        stageSizeRef.current = { w: reqW, h: reqH };
        void resizeStageWindow(reqW, reqH);
      }, 420);
    }
  }, [hydrated, targetLayout.width, targetLayout.height, targetLayout.radius, targetOrbSize, orbVisible, settingsOpen, targetDrawerH]);

  // Press elasticity
  useEffect(() => {
    springs.current.mainScale.target = isPressed ? 0.976 : 1.0;
  }, [isPressed]);

  // Sync full params & live shapes when mode switches back to liquid
  useEffect(() => {
    if (!hydrated) return;
    if (glass.mode === 'liquid' && latestShapesRef.current.length > 0) {
      void pushGlassShapes(latestShapesRef.current);
      void pushGlassParams(glass);
    }
  }, [hydrated, glass.mode]);

  // Keep safe-zone bridge pointerEvents synced without putting dynamic style props in JSX
  useEffect(() => {
    if (safeBridgeRef.current) {
      safeBridgeRef.current.style.pointerEvents = orbVisible ? 'auto' : 'none';
    }
  }, [orbVisible]);

  // 3. 120Hz lockstep spring integrator driving BOTH D3D11 SDF shapes & React DOM
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let forceFrames = 6;

    const tick = (now: number) => {
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.033);
      lastTime = now;

      const sp = springs.current;
      const m1 = stepSpring(sp.mainW, dt, 260, 22);
      const m2 = stepSpring(sp.mainH, dt, 260, 22);
      const m3 = stepSpring(sp.mainR, dt, 260, 24);
      const m4 = stepSpring(sp.mainScale, dt, 460, 26);
      const m5 = stepSpring(sp.orbSize, dt, 280, 22);
      const m6 = stepSpring(sp.orbProgress, dt, 340, 22);
      const m7 = stepSpring(sp.orbElev, dt, 240, 20);
      const m8 = stepSpring(sp.drawerH, dt, 260, 24);
      const moving = m1 || m2 || m3 || m4 || m5 || m6 || m7 || m8;

      if (moving || forceFrames > 0) {
        if (forceFrames > 0) forceFrames--;

        const rawW = sp.mainW.current;
        const rawH = sp.mainH.current;
        const scale = sp.mainScale.current;

        const w = rawW * scale;
        const h = rawH * scale;
        const x = PAD_X + (rawW - w) * 0.5;
        const y = PAD_TOP + (rawH - h) * 0.5;
        const r = Math.min(sp.mainR.current * scale, h * 0.5);

        // Detached Settings Orb pop-out geometry (completely separated from player body)
        const p = Math.max(0, sp.orbProgress.current);
        const clampedP = Math.min(1.12, p);
        const orbActive = clampedP > 0.08;
        const fullOrbSize = sp.orbSize.current;
        const renderOrbSize = Math.max(4, fullOrbSize * (0.28 + 0.72 * clampedP));

        // Springs cleanly outward from right side to full detached resting position (+ORB_GAP)
        const restCenterX = x + w + ORB_GAP + fullOrbSize * 0.5;
        const hiddenCenterX = x + w + 4;
        const orbCenterX = hiddenCenterX + (restCenterX - hiddenCenterX) * clampedP;
        const orbCenterY = y + h * 0.5;
        const satX = orbCenterX - renderOrbSize * 0.5;
        const satY = orbCenterY - renderOrbSize * 0.5;

        const dH = sp.drawerH.current;
        const drawerActive = dH > 10;
        const drawerY = PAD_TOP + rawH + 16;

        const shapes: SdfShape[] = [
          {
            x,
            y,
            width: w,
            height: h,
            radius: r,
            elevation: isPressed ? 0.78 : 1.08,
            active: true,
            detached: false,
          },
          {
            x: satX,
            y: satY,
            width: renderOrbSize,
            height: renderOrbSize,
            radius: renderOrbSize * 0.5,
            elevation: sp.orbElev.current * Math.min(1, clampedP),
            active: orbActive,
            detached: true, // Always completely separated — ZERO sticking!
          },
          {
            x: PAD_X,
            y: drawerY,
            width: DRAWER_WIDTH,
            height: Math.max(dH, 1),
            radius: 26,
            elevation: 0.96,
            active: drawerActive,
            detached: true, // Settings drawer also cleanly separated!
          },
        ];

        latestShapesRef.current = shapes;

        if (mainRef.current) {
          mainRef.current.style.left = `${x}px`;
          mainRef.current.style.top = `${y}px`;
          mainRef.current.style.width = `${w}px`;
          mainRef.current.style.height = `${h}px`;
          mainRef.current.style.borderRadius = `${r}px`;
        }
        if (satRef.current) {
          satRef.current.style.left = `${satX}px`;
          satRef.current.style.top = `${satY}px`;
          satRef.current.style.width = `${renderOrbSize}px`;
          satRef.current.style.height = `${renderOrbSize}px`;
          satRef.current.style.opacity = orbActive ? `${Math.min(1, (clampedP - 0.08) / 0.55)}` : '0';
          satRef.current.style.pointerEvents = orbActive ? 'auto' : 'none';
        }
        // Safe-Zone Bridge corridor spanning seamlessly from player right edge across the gap to & around the orb
        if (safeBridgeRef.current) {
          const bridgeLeft = x + w - 24;
          const bridgeRight = x + w + ORB_GAP + fullOrbSize + 14;
          const bridgeTop = Math.min(y, orbCenterY - fullOrbSize * 0.5 - 14);
          const bridgeBottom = Math.max(y + h, orbCenterY + fullOrbSize * 0.5 + 14);
          safeBridgeRef.current.style.left = `${bridgeLeft}px`;
          safeBridgeRef.current.style.top = `${bridgeTop}px`;
          safeBridgeRef.current.style.width = `${bridgeRight - bridgeLeft}px`;
          safeBridgeRef.current.style.height = `${bridgeBottom - bridgeTop}px`;
        }
        if (drawerRef.current) {
          drawerRef.current.style.left = `${PAD_X}px`;
          drawerRef.current.style.top = `${drawerY}px`;
          drawerRef.current.style.width = `${DRAWER_WIDTH}px`;
          drawerRef.current.style.height = `${Math.max(dH, 1)}px`;
          drawerRef.current.style.opacity = drawerActive
            ? `${Math.min(1, (dH - 10) / 110)}`
            : '0';
          drawerRef.current.style.pointerEvents = drawerActive ? 'auto' : 'none';
        }

        if (glassModeRef.current === 'liquid') {
          void pushGlassShapes(shapes);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPressed]);

  const isLiquid = glass.mode === 'liquid';
  const useLightText = !glass.adaptiveTint || stats.isDarkBackdrop || !isLiquid;

  const ecoCardClass = !isLiquid
    ? 'bg-gradient-to-br from-white/18 via-white/8 to-white/4 border border-white/28 shadow-[0_14px_34px_rgba(0,0,0,0.28),inset_0_1px_1px_rgba(255,255,255,0.5)]'
    : 'bg-transparent border border-transparent';

  const handleTriggerRipple = (x: number, y: number, strength = 1.0) => {
    if (isLiquid) {
      void triggerRipple(x, y, strength);
    }
  };

  const handleMainMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const distFromRight = rect.right - e.clientX;
    if (distFromRight <= RIGHT_TRIGGER_THRESHOLD_PX) {
      inRightTriggerRef.current = true;
      revealOrb();
    } else if (inRightTriggerRef.current) {
      inRightTriggerRef.current = false;
      scheduleHideOrbIfOutside();
    }
  };

  const handleMainMouseLeave = () => {
    setIsPressed(false);
    inRightTriggerRef.current = false;
    scheduleHideOrbIfOutside();
  };

  const handleMainMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, [data-no-drag="true"]')) {
      return;
    }
    if (e.button === 0) {
      setIsPressed(true);
      handleTriggerRipple(e.clientX, e.clientY, 0.72);
      void startWindowDrag().finally(() => {
        setIsPressed(false);
        saveNow();
      });
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      {/* ================================================================= */}
      {/* INVISIBLE SAFE-ZONE BRIDGE (Only active when orb is revealed)     */}
      {/* Bridges right edge of player -> 16px gap -> around Settings Orb   */}
      {/* ================================================================= */}
      <div
        ref={safeBridgeRef}
        onMouseEnter={() => {
          inSafeBridgeRef.current = true;
          cancelHideTimer();
        }}
        onMouseLeave={() => {
          inSafeBridgeRef.current = false;
          scheduleHideOrbIfOutside();
        }}
        style={{ position: 'absolute', zIndex: 5 }}
      />

      {/* ================================================================= */}
      {/* SHAPE 0: Active Widget Main Liquid Glass Card                     */}
      {/* ================================================================= */}
      <div
        ref={mainRef}
        onMouseMove={handleMainMouseMove}
        onMouseDown={handleMainMouseDown}
        onMouseUp={() => setIsPressed(false)}
        onMouseLeave={handleMainMouseLeave}
        style={{ position: 'absolute', zIndex: 10 }}
        className={`cursor-grab active:cursor-grabbing overflow-hidden transition-colors duration-300 ${ecoCardClass}`}
      >
        {plugin.render({
          viewMode,
          useLightText,
          isLiquid,
          settingsOpen,
          onSetViewMode: setViewMode,
          onCycleViewMode: cycleViewMode,
          onToggleSettings: toggleSettingsOpen,
          onTriggerRipple: handleTriggerRipple,
        })}
      </div>

      {/* ================================================================= */}
      {/* SHAPE 1: Detached Hover-Reveal Settings Orb                       */}
      {/* ================================================================= */}
      <div
        ref={satRef}
        onMouseEnter={() => {
          inOrbRef.current = true;
          cancelHideTimer();
          springs.current.orbElev.target = 1.45;
        }}
        onMouseLeave={() => {
          inOrbRef.current = false;
          springs.current.orbElev.target = 1.08;
          scheduleHideOrbIfOutside();
        }}
        onClick={(e) => {
          e.stopPropagation();
          handleTriggerRipple(e.clientX, e.clientY, 0.95);
          toggleSettingsOpen();
        }}
        title={settingsOpen ? '收起外观与材质设置' : '打开外观与材质设置（Liquid 4大预设 / Eco）'}
        style={{ position: 'absolute', borderRadius: 999, zIndex: 20 }}
        className={`flex items-center justify-center cursor-pointer transition-colors duration-300 ${ecoCardClass}`}
      >
        {settingsOpen ? (
          <X
            className={`${viewMode === 'compact' ? 'w-5 h-5' : 'w-4 h-4'} ${
              useLightText ? 'text-white' : 'text-slate-900'
            }`}
          />
        ) : (
          <Settings2
            className={`${viewMode === 'compact' ? 'w-5 h-5' : 'w-[18px] h-[18px]'} transition-transform duration-300 hover:rotate-45 ${
              useLightText ? 'text-white/90' : 'text-slate-800'
            }`}
          />
        )}
      </div>

      {/* ================================================================= */}
      {/* SHAPE 2: Official Liquid Glass Settings Drawer                    */}
      {/* ================================================================= */}
      <div
        ref={drawerRef}
        style={{ position: 'absolute', borderRadius: 26, zIndex: 15 }}
        className={`overflow-hidden transition-colors duration-300 ${ecoCardClass}`}
      >
        <GlassSettingsDrawer useLightText={useLightText} />
      </div>
    </div>
  );
};
