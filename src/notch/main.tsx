import { createRoot } from 'react-dom/client';
import { Notch } from '../components/Notch/Notch';
import { useAssistantState } from '../hooks/useAssistant';
import '../styles/tokens.css';
import '../styles/notch.css';

function NotchApp() {
  const { state, geometry } = useAssistantState();
  return <Notch state={state} geometry={geometry} />;
}

createRoot(document.getElementById('root')!).render(<NotchApp />);
