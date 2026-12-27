import { createRoot } from 'react-dom/client';
import { Walkthrough } from './Walkthrough';
import type { Demo } from './model';
import './style.css';

const data: Demo = JSON.parse(document.getElementById('sample')!.textContent!);
createRoot(document.getElementById('root')!).render(<Walkthrough data={data} />);
