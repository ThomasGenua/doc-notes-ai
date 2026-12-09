import type { ComponentType } from 'react';
import { LanguageProvider } from './hooks/useLanguage';

const Root = ({ Entry }: { Entry: ComponentType }) => <LanguageProvider><Entry /></LanguageProvider>;
export default Root;
