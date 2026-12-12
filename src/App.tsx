import { LiquidIslandHost } from './components/LiquidIslandHost';
import { registerBuiltinWidgets } from './widgets/registerWidgets';

registerBuiltinWidgets();

export function App() {
  return <LiquidIslandHost />;
}

export default App;
