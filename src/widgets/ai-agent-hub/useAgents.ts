import { useEffect, useState } from 'react';
import {
  EMPTY_AGENTS_SNAPSHOT,
  fetchAgentsSnapshot,
  subscribeAgents,
  type AgentsSnapshot,
} from '../../core/agentBridge';

export function useAgents() {
  const [snapshot, setSnapshot] = useState<AgentsSnapshot>(EMPTY_AGENTS_SNAPSHOT);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    let active = true;
    void fetchAgentsSnapshot().then((snap) => {
      if (active) setSnapshot(snap);
    });

    const unsubPromise = subscribeAgents((snap) => {
      if (active) setSnapshot(snap);
    });

    const tick = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(tick);
      void unsubPromise.then((u) => u());
    };
  }, []);

  return { snapshot, nowSec };
}
