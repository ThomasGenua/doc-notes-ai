import { useEffect, useCallback } from 'react';
import { ViewType } from '@/types/medical';
import { isViewEnabled } from '@/lib/viewReadiness';

/**
 * Navigate, unless the build does not ship that screen.
 *
 * Six of the nine navigation shortcuts pointed at views outside the pilot, so
 * pressing `4` or `g p` opened "not part of the pilot". A shortcut for a screen
 * this build does not have should do nothing at all, the same way its sidebar
 * entry is simply absent — the alternative is teaching a clinician that the
 * keyboard is unreliable.
 *
 * Every navigating shortcut goes through here rather than each being guarded,
 * because there are sixteen of them and the seventeenth would have been added
 * without the check.
 */
function go(config: KeyboardShortcutsConfig, view: ViewType): void {
  if (!isViewEnabled(view)) return;
  config.onNavigate(view);
}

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
          go(config, 'dashboard');
          break;
        case '2':
          go(config, 'chat');
          break;
        case '3':
          go(config, 'appointments');
          break;
        case '4':
          go(config, 'appointment-calendar');
          break;
        case '5':
          go(config, 'prescriptions');
          break;
        case '6':
          go(config, 'labs');
          break;
        case '7':
          go(config, 'notes');
          break;
        case '8':
          go(config, 'tasks');
          break;
        case '9':
          go(config, 'calculators');
          break;
        case '?':
          config.onShowHelp();
          break;
        // G+key navigation shortcuts
        case 'g':
          // Set a flag to check for the next key
          document.addEventListener('keydown', function gHandler(nextE: KeyboardEvent) {
            document.removeEventListener('keydown', gHandler);
            switch (nextE.key.toLowerCase()) {
              case 'p':
                nextE.preventDefault();
                go(config, 'appointment-calendar');
                break;
              case 'n':
                nextE.preventDefault();
                go(config, 'notes');
                break;
              case 't':
                nextE.preventDefault();
                go(config, 'tasks');
                break;
              case 'a':
                nextE.preventDefault();
                go(config, 'appointments');
                break;
              case 'd':
                nextE.preventDefault();
                go(config, 'dashboard');
                break;
              case 'l':
                nextE.preventDefault();
                go(config, 'labs');
                break;
              case 'r':
                nextE.preventDefault();
                go(config, 'prescriptions');
                break;
            }
          }, { once: true });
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
  { keys: ['4'], description: 'Go to Schedule' },
  { keys: ['5'], description: 'Go to Prescriptions' },
  { keys: ['6'], description: 'Go to Lab Results' },
  { keys: ['7'], description: 'Go to Notes' },
  { keys: ['8'], description: 'Go to Tasks' },
  { keys: ['9'], description: 'Go to Calculators' },
  { keys: ['G', 'P'], description: 'Go to Schedule' },
  { keys: ['G', 'N'], description: 'Go to Notes' },
  { keys: ['G', 'T'], description: 'Go to Tasks' },
  { keys: ['G', 'A'], description: 'Go to Appointments' },
  { keys: ['G', 'D'], description: 'Go to Dashboard' },
  { keys: ['G', 'L'], description: 'Go to Labs' },
  { keys: ['G', 'R'], description: 'Go to Prescriptions' },
  { keys: ['?'], description: 'Show this help dialog' },
  { keys: ['Esc'], description: 'Close dialogs / Blur inputs' },
];
