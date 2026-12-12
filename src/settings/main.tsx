import { createRoot } from 'react-dom/client';
import { SettingsApp } from '../components/Settings/SettingsApp';
import '../styles/tokens.css';
import '../styles/settings.css';

createRoot(document.getElementById('root')!).render(<SettingsApp />);
