import { useEffect, useCallback } from 'react';
import { ViewType } from '@/types/medical';

interface KeyboardShortcutsConfig {
  onNavigate: (view: ViewType) => void;
  onNewNote: () => void;
  onNewAppointment: () => void;
  onNewPrescription: () => void;
  onOpenSearch: () => void;
  onShowHelp: () => void;
}

export function useKeyboardShortcuts(config: KeyboardShortcutsConfig) {
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    // Check if user is typing in an input or textarea
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      // Only escape should work in inputs
      if (e.key === 'Escape') {
        target.blur();
      }
      return;
    }

    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    const modifierKey = isMac ? e.metaKey : e.ctrlKey;

    // Cmd/Ctrl + Key shortcuts
    if (modifierKey) {
      switch (e.key.toLowerCase()) {
        case 'n':
          e.preventDefault();
          config.onNewNote();
          break;
        case 'a':
          e.preventDefault();
          config.onNewAppointment();
          break;
        case 'p':
          e.preventDefault();
          config.onNewPrescription();
          break;
        case 'k':
          e.preventDefault();
          config.onOpenSearch();
          break;
        case '/':
          e.preventDefault();
          config.onShowHelp();
          break;
      }
      return;
    }

    // Number shortcuts for quick navigation (without modifier)
    if (!e.shiftKey && !e.altKey) {
      switch (e.key) {
        case '1':
          config.onNavigate('dashboard');
          break;
        case '2':
          config.onNavigate('chat');
          break;
        case '3':
          config.onNavigate('appointments');
          break;
        case '4':
          config.onNavigate('patients');
          break;
        case '5':
          config.onNavigate('prescriptions');
          break;
        case '6':
          config.onNavigate('labs');
          break;
        case '7':
          config.onNavigate('notes');
          break;
        case '8':
          config.onNavigate('tasks');
          break;
        case '9':
          config.onNavigate('calculators');
          break;
        case '?':
          config.onShowHelp();
          break;
      }
    }
  }, [config]);

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);
}

export const keyboardShortcutsList = [
  { keys: ['⌘/Ctrl', 'N'], description: 'New patient note' },
  { keys: ['⌘/Ctrl', 'A'], description: 'New appointment' },
  { keys: ['⌘/Ctrl', 'P'], description: 'New prescription' },
  { keys: ['⌘/Ctrl', 'K'], description: 'Open global search' },
  { keys: ['⌘/Ctrl', '/'], description: 'Show keyboard shortcuts' },
  { keys: ['1'], description: 'Go to Dashboard' },
  { keys: ['2'], description: 'Go to AI Assistant' },
  { keys: ['3'], description: 'Go to Appointments' },
  { keys: ['4'], description: 'Go to Patients' },
  { keys: ['5'], description: 'Go to Prescriptions' },
  { keys: ['6'], description: 'Go to Lab Results' },
  { keys: ['7'], description: 'Go to Notes' },
  { keys: ['8'], description: 'Go to Tasks' },
  { keys: ['9'], description: 'Go to Calculators' },
  { keys: ['?'], description: 'Show this help dialog' },
  { keys: ['Esc'], description: 'Close dialogs / Blur inputs' },
];
