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
const CARD_GAP = 14; // Clean detached spacing between Music Card and AI Agent Card
const DRAWER_WIDTH = 560;
const ORB_GAP = 16; // Clean detached gap between anchor card and Settings Orb
const RIGHT_TRIGGER_THRESHOLD_PX = 68;
const ORB_HIDE_DELAY_MS = 280;

export const LiquidIslandHost: React.FC = () => {
  const {
    hydrated,
    glass,
    viewMode,
    agentViewMode,
    showMusic,
    showAgents,
    layoutDirection,
    settingsOpen,
    advancedSlidersOpen,
    stats,
    hydrate,
    setEngineMode,
    setGlassField,
    setViewMode,
    cycleViewMode,
    setAgentViewMode,
    cycleAgentViewMode,
    toggleSettingsOpen,
    setSettingsOpen,
    setStats,
    saveNow,
  } = useAppStore();

  const [pressedCard, setPressedCard] = useState<'music' | 'agents' | null>(null);
  const [orbHoveredOrTriggered, setOrbHoveredOrTriggered] = useState(false);

  const orbVisible = orbHoveredOrTriggered || settingsOpen;

  const musicRef = useRef<HTMLDivElement>(null);
  const agentRef = useRef<HTMLDivElement>(null);
  const satRef = useRef<HTMLDivElement>(null);
  const safeBridgeRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const inRightTriggerRef = useRef(false);
  const inSafeBridgeRef = useRef(false);
  const inOrbRef = useRef(false);
  const hideOrbTimerRef = useRef<number | null>(null);

  const musicPlugin = widgetRegistry.get('music-player')!;
  const agentPlugin = widgetRegistry.get('ai-agent-hub')!;

  const musicLayout = musicPlugin.getLayout(viewMode);
  const agentLayout = agentPlugin.getLayout(agentViewMode);

  // Compute exact target positions for both detached cards
  const musicTargetX = PAD_X;
  const musicTargetY = PAD_TOP;

  const agentTargetX =
    showMusic && layoutDirection === 'horizontal'
      ? PAD_X + musicLayout.width + CARD_GAP
      : PAD_X;
  const agentTargetY =
    showMusic && layoutDirection === 'vertical'
      ? PAD_TOP + musicLayout.height + CARD_GAP
      : PAD_TOP;

  // Settings Orb anchors to the rightmost top card:
  // - Vertical or single card: top visible card (Music if shown, else AI Agent)
  // - Horizontal with both cards: rightmost card (AI Agent)
  const orbAnchorIsAgent = !showMusic || (showAgents && layoutDirection === 'horizontal');
  const orbAnchorMode = orbAnchorIsAgent ? agentViewMode : viewMode;
  const orbAnchorLayout = orbAnchorIsAgent ? agentLayout : musicLayout;
  const targetOrbSize = orbAnchorMode === 'compact' ? orbAnchorLayout.height : 54;

  const targetDrawerH = settingsOpen ? (advancedSlidersOpen ? 328 : 222) : 0;

  const springs = useRef({
    musicX: { current: musicTargetX, target: musicTargetX, velocity: 0 },
    musicY: { current: musicTargetY, target: musicTargetY, velocity: 0 },
    musicW: { current: musicLayout.width, target: musicLayout.width, velocity: 0 },
    musicH: { current: musicLayout.height, target: musicLayout.height, velocity: 0 },
    musicR: { current: musicLayout.radius, target: musicLayout.radius, velocity: 0 },
    musicVis: { current: showMusic ? 1 : 0, target: showMusic ? 1 : 0, velocity: 0 },
    musicScale: { current: 1.0, target: 1.0, velocity: 0 },

    agentX: { current: agentTargetX, target: agentTargetX, velocity: 0 },
    agentY: { current: agentTargetY, target: agentTargetY, velocity: 0 },
    agentW: { current: agentLayout.width, target: agentLayout.width, velocity: 0 },
    agentH: { current: agentLayout.height, target: agentLayout.height, velocity: 0 },
    agentR: { current: agentLayout.radius, target: agentLayout.radius, velocity: 0 },
    agentVis: { current: showAgents ? 1 : 0, target: showAgents ? 1 : 0, velocity: 0 },
    agentScale: { current: 1.0, target: 1.0, velocity: 0 },

    orbProgress: { current: 0, target: 0, velocity: 0 },
    orbSize: { current: targetOrbSize, target: targetOrbSize, velocity: 0 },
    orbElev: { current: 1.08, target: 1.08, velocity: 0 },
    drawerH: { current: 0, target: 0, velocity: 0 },
  });

  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 540, h: 410 });
  const shrinkTimerRef = useRef<number | null>(null);
  const latestShapesRef = useRef<SdfShape[]>([]);
  const glassModeRef = useRef(glass.mode);
  glassModeRef.current = glass.mode;

  const layoutStateRef = useRef({
    showMusic,
    showAgents,
    layoutDirection,
    orbAnchorIsAgent,
    pressedCard,
  });
  layoutStateRef.current = {
    showMusic,
    showAgents,
    layoutDirection,
    orbAnchorIsAgent,
    pressedCard,
  };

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

  // 2. Update spring targets + adaptive tight stage window sizing (grow before spring, shrink after settle)
  useEffect(() => {
    if (!hydrated) return;

    const sp = springs.current;
    sp.musicX.target = musicTargetX;
    sp.musicY.target = musicTargetY;
    sp.musicW.target = musicLayout.width;
    sp.musicH.target = musicLayout.height;
    sp.musicR.target = musicLayout.radius;
    sp.musicVis.target = showMusic ? 1 : 0;

    sp.agentX.target = agentTargetX;
    sp.agentY.target = agentTargetY;
    sp.agentW.target = agentLayout.width;
    sp.agentH.target = agentLayout.height;
    sp.agentR.target = agentLayout.radius;
    sp.agentVis.target = showAgents ? 1 : 0;

    sp.orbSize.target = targetOrbSize;
    sp.orbProgress.target = orbVisible ? 1 : 0;
    sp.drawerH.target = targetDrawerH;

    const musicRight = showMusic ? musicTargetX + musicLayout.width : 0;
    const agentRight = showAgents ? agentTargetX + agentLayout.width : 0;
    const cardsMaxRight = Math.max(musicRight, agentRight);

    const anchorRight = orbAnchorIsAgent ? agentRight : musicRight;
    const orbLaneRight = anchorRight + ORB_GAP + targetOrbSize + PAD_X;
    const drawerRight = settingsOpen ? PAD_X + DRAWER_WIDTH + PAD_X : 0;
    const reqW = Math.ceil(Math.max(cardsMaxRight + PAD_X, orbLaneRight, drawerRight));

    const musicBottom = showMusic ? musicTargetY + musicLayout.height : 0;
    const agentBottom = showAgents ? agentTargetY + agentLayout.height : 0;
    const cardsMaxBottom = Math.max(musicBottom, agentBottom);
    const drawerTotalH = settingsOpen ? 16 + targetDrawerH : 0;
    const reqH = Math.ceil(cardsMaxBottom + drawerTotalH + PAD_BOTTOM);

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

    if (
      needsShrink ||
      (needsGrow && (reqW < Math.max(cur.w, reqW) || reqH < Math.max(cur.h, reqH)))
    ) {
      shrinkTimerRef.current = window.setTimeout(() => {
        shrinkTimerRef.current = null;
        stageSizeRef.current = { w: reqW, h: reqH };
        void resizeStageWindow(reqW, reqH);
      }, 420);
    }
  }, [
    hydrated,
    showMusic,
    showAgents,
    layoutDirection,
    musicTargetX,
    musicTargetY,
    musicLayout.width,
    musicLayout.height,
    musicLayout.radius,
    agentTargetX,
    agentTargetY,
    agentLayout.width,
    agentLayout.height,
    agentLayout.radius,
    orbAnchorIsAgent,
    targetOrbSize,
    orbVisible,
    settingsOpen,
    targetDrawerH,
  ]);

  // Press elasticity per card
  useEffect(() => {
    springs.current.musicScale.target = pressedCard === 'music' ? 0.978 : 1.0;
    springs.current.agentScale.target = pressedCard === 'agents' ? 0.978 : 1.0;
  }, [pressedCard]);

  // Sync full params & live shapes when mode switches back to liquid
  useEffect(() => {
    if (!hydrated) return;
    if (glass.mode === 'liquid' && latestShapesRef.current.length > 0) {
      void pushGlassShapes(latestShapesRef.current);
      void pushGlassParams(glass);
    }
  }, [hydrated, glass.mode]);

  // Keep safe-zone bridge pointerEvents synced cleanly
  useEffect(() => {
    if (safeBridgeRef.current) {
      safeBridgeRef.current.style.pointerEvents = orbVisible ? 'auto' : 'none';
    }
  }, [orbVisible]);

  // 3. 120Hz lockstep spring loop driving ALL detached D3D11 SDF shapes & React DOM
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let forceFrames = 8;

    const tick = (now: number) => {
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.033);
      lastTime = now;

      const sp = springs.current;
      const m1 = stepSpring(sp.musicX, dt, 260, 23);
      const m2 = stepSpring(sp.musicY, dt, 260, 23);
      const m3 = stepSpring(sp.musicW, dt, 260, 22);
      const m4 = stepSpring(sp.musicH, dt, 260, 22);
      const m5 = stepSpring(sp.musicR, dt, 260, 24);
      const m6 = stepSpring(sp.musicVis, dt, 300, 24);
      const m7 = stepSpring(sp.musicScale, dt, 460, 26);

      const a1 = stepSpring(sp.agentX, dt, 260, 23);
      const a2 = stepSpring(sp.agentY, dt, 260, 23);
      const a3 = stepSpring(sp.agentW, dt, 260, 22);
      const a4 = stepSpring(sp.agentH, dt, 260, 22);
      const a5 = stepSpring(sp.agentR, dt, 260, 24);
      const a6 = stepSpring(sp.agentVis, dt, 300, 24);
      const a7 = stepSpring(sp.agentScale, dt, 460, 26);

      const o1 = stepSpring(sp.orbSize, dt, 280, 22);
      const o2 = stepSpring(sp.orbProgress, dt, 340, 22);
      const o3 = stepSpring(sp.orbElev, dt, 240, 20);
      const d1 = stepSpring(sp.drawerH, dt, 260, 24);

      const moving =
        m1 || m2 || m3 || m4 || m5 || m6 || m7 ||
        a1 || a2 || a3 || a4 || a5 || a6 || a7 ||
        o1 || o2 || o3 || d1;

      if (moving || forceFrames > 0) {
        if (forceFrames > 0) forceFrames--;

        const st = layoutStateRef.current;

        // Card 0: Music Player
        const mVis = Math.max(0, Math.min(1.05, sp.musicVis.current));
        const mActive = mVis > 0.08;
        const mScale = sp.musicScale.current * (0.85 + 0.15 * Math.min(1, mVis));
        const mW = sp.musicW.current * mScale;
        const mH = sp.musicH.current * mScale;
        const mX = sp.musicX.current + (sp.musicW.current - mW) * 0.5;
        const mY = sp.musicY.current + (sp.musicH.current - mH) * 0.5;
        const mR = Math.min(sp.musicR.current * mScale, mH * 0.5);

        // Card 1: AI Agent Hub
        const aVis = Math.max(0, Math.min(1.05, sp.agentVis.current));
        const aActive = aVis > 0.08;
        const aScale = sp.agentScale.current * (0.85 + 0.15 * Math.min(1, aVis));
        const aW = sp.agentW.current * aScale;
        const aH = sp.agentH.current * aScale;
        const aX = sp.agentX.current + (sp.agentW.current - aW) * 0.5;
        const aY = sp.agentY.current + (sp.agentH.current - aH) * 0.5;
        const aR = Math.min(sp.agentR.current * aScale, aH * 0.5);

        // Card 2: Detached Settings Orb anchored to rightmost top card
        const anchorX = st.orbAnchorIsAgent ? aX : mX;
        const anchorY = st.orbAnchorIsAgent ? aY : mY;
        const anchorW = st.orbAnchorIsAgent ? aW : mW;
        const anchorH = st.orbAnchorIsAgent ? aH : mH;

        const p = Math.max(0, sp.orbProgress.current);
        const clampedP = Math.min(1.12, p);
        const orbActive = clampedP > 0.08;
        const fullOrbSize = sp.orbSize.current;
        const renderOrbSize = Math.max(4, fullOrbSize * (0.28 + 0.72 * clampedP));

        const restCenterX = anchorX + anchorW + ORB_GAP + fullOrbSize * 0.5;
        const hiddenCenterX = anchorX + anchorW + 4;
        const orbCenterX = hiddenCenterX + (restCenterX - hiddenCenterX) * clampedP;
        const orbCenterY = anchorY + anchorH * 0.5;
        const satX = orbCenterX - renderOrbSize * 0.5;
        const satY = orbCenterY - renderOrbSize * 0.5;

        // Card 3: Detached Official Settings Drawer below bottommost active card
        const mBottom = mActive ? sp.musicY.current + sp.musicH.current : 0;
        const aBottom = aActive ? sp.agentY.current + sp.agentH.current : 0;
        const drawerY = Math.max(mBottom, aBottom, PAD_TOP + 64) + 16;
        const dH = sp.drawerH.current;
        const drawerActive = dH > 10;

        // Every card is cleanly detached (`detached: true`) — crisp independent glass bodies!
        const shapes: SdfShape[] = [
          {
            x: mX,
            y: mY,
            width: mW,
            height: mH,
            radius: mR,
            elevation: st.pressedCard === 'music' ? 0.78 : 1.08,
            active: mActive,
            detached: true,
          },
          {
            x: aX,
            y: aY,
            width: aW,
            height: aH,
            radius: aR,
            elevation: st.pressedCard === 'agents' ? 0.78 : 1.06,
            active: aActive,
            detached: true,
          },
          {
            x: satX,
            y: satY,
            width: renderOrbSize,
            height: renderOrbSize,
            radius: renderOrbSize * 0.5,
            elevation: sp.orbElev.current * Math.min(1, clampedP),
            active: orbActive,
            detached: true,
          },
          {
            x: PAD_X,
            y: drawerY,
            width: DRAWER_WIDTH,
            height: Math.max(dH, 1),
            radius: 26,
            elevation: 0.96,
            active: drawerActive,
            detached: true,
          },
        ];

        latestShapesRef.current = shapes;

        // Apply lockstep DOM geometry
        if (musicRef.current) {
          musicRef.current.style.left = `${mX}px`;
          musicRef.current.style.top = `${mY}px`;
          musicRef.current.style.width = `${mW}px`;
          musicRef.current.style.height = `${mH}px`;
          musicRef.current.style.borderRadius = `${mR}px`;
          musicRef.current.style.opacity = mActive ? `${Math.min(1, mVis)}` : '0';
          musicRef.current.style.pointerEvents = mActive ? 'auto' : 'none';
        }
        if (agentRef.current) {
          agentRef.current.style.left = `${aX}px`;
          agentRef.current.style.top = `${aY}px`;
          agentRef.current.style.width = `${aW}px`;
          agentRef.current.style.height = `${aH}px`;
          agentRef.current.style.borderRadius = `${aR}px`;
          agentRef.current.style.opacity = aActive ? `${Math.min(1, aVis)}` : '0';
          agentRef.current.style.pointerEvents = aActive ? 'auto' : 'none';
        }
        if (satRef.current) {
          satRef.current.style.left = `${satX}px`;
          satRef.current.style.top = `${satY}px`;
          satRef.current.style.width = `${renderOrbSize}px`;
          satRef.current.style.height = `${renderOrbSize}px`;
          satRef.current.style.opacity = orbActive
            ? `${Math.min(1, (clampedP - 0.08) / 0.55)}`
            : '0';
          satRef.current.style.pointerEvents = orbActive ? 'auto' : 'none';
        }
        if (safeBridgeRef.current) {
          const bridgeLeft = anchorX + anchorW - 24;
          const bridgeRight = anchorX + anchorW + ORB_GAP + fullOrbSize + 14;
          const bridgeTop = Math.min(anchorY, orbCenterY - fullOrbSize * 0.5 - 14);
          const bridgeBottom = Math.max(anchorY + anchorH, orbCenterY + fullOrbSize * 0.5 + 14);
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
  }, []);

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

  const handleAnchorCardMouseMove = (
    card: 'music' | 'agents',
    e: React.MouseEvent<HTMLDivElement>,
  ) => {
    const isOrbAnchor = (card === 'agents') === orbAnchorIsAgent;
    if (!isOrbAnchor) return;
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

  const handleCardMouseLeave = (card: 'music' | 'agents') => {
    setPressedCard((cur) => (cur === card ? null : cur));
    if ((card === 'agents') === orbAnchorIsAgent) {
      inRightTriggerRef.current = false;
      scheduleHideOrbIfOutside();
    }
  };

  const handleCardMouseDown = (card: 'music' | 'agents', e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, [data-no-drag="true"]')) {
      return;
    }
    if (e.button === 0) {
      setPressedCard(card);
      handleTriggerRipple(e.clientX, e.clientY, 0.72);
      void startWindowDrag().finally(() => {
        setPressedCard(null);
        saveNow();
      });
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      {/* INVISIBLE SAFE-ZONE BRIDGE */}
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

      {/* SHAPE 0: Built-in Plugin #1 — Windows SMTC Music Player */}
      <div
        ref={musicRef}
        onMouseMove={(e) => handleAnchorCardMouseMove('music', e)}
        onMouseDown={(e) => handleCardMouseDown('music', e)}
        onMouseUp={() => setPressedCard(null)}
        onMouseLeave={() => handleCardMouseLeave('music')}
        style={{ position: 'absolute', zIndex: 10 }}
        className={`cursor-grab active:cursor-grabbing overflow-hidden transition-colors duration-300 ${ecoCardClass}`}
      >
        {musicPlugin.render({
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

      {/* SHAPE 1: Built-in Plugin #2 — AI Agent Hub (Antigravity + Codex) */}
      <div
        ref={agentRef}
        onMouseMove={(e) => handleAnchorCardMouseMove('agents', e)}
        onMouseDown={(e) => handleCardMouseDown('agents', e)}
        onMouseUp={() => setPressedCard(null)}
        onMouseLeave={() => handleCardMouseLeave('agents')}
        style={{ position: 'absolute', zIndex: 10 }}
        className={`cursor-grab active:cursor-grabbing overflow-hidden transition-colors duration-300 ${ecoCardClass}`}
      >
        {agentPlugin.render({
          viewMode: agentViewMode,
          useLightText,
          isLiquid,
          settingsOpen,
          onSetViewMode: setAgentViewMode,
          onCycleViewMode: cycleAgentViewMode,
          onToggleSettings: toggleSettingsOpen,
          onTriggerRipple: handleTriggerRipple,
        })}
      </div>

      {/* SHAPE 2: Detached Hover-Reveal Settings Orb */}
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
        title={settingsOpen ? '收起外观与模块设置' : '打开外观、材质与模块设置'}
        style={{ position: 'absolute', borderRadius: 999, zIndex: 20 }}
        className={`flex items-center justify-center cursor-pointer transition-colors duration-300 ${ecoCardClass}`}
      >
        {settingsOpen ? (
          <X
            className={`${orbAnchorMode === 'compact' ? 'w-5 h-5' : 'w-4 h-4'} ${
              useLightText ? 'text-white' : 'text-slate-900'
            }`}
          />
        ) : (
          <Settings2
            className={`${orbAnchorMode === 'compact' ? 'w-5 h-5' : 'w-[18px] h-[18px]'} transition-transform duration-300 hover:rotate-45 ${
              useLightText ? 'text-white/90' : 'text-slate-800'
            }`}
          />
        )}
      </div>

      {/* SHAPE 3: Official Liquid Glass Settings Drawer */}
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
