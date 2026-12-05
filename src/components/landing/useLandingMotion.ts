import { useEffect, useRef, useState } from 'react';

export function useLandingMotion(language: string) {
  const main = useRef<HTMLElement>(null);
  const [heroVisible, setHeroVisible] = useState(true);

  useEffect(() => {
    const root = main.current;
    if (!root) return;
    const hero = root.querySelector('.landing-hero');
    let heroOnscreen = true;
    const updatePlayback = () => {
      root.toggleAttribute('data-page-hidden', document.hidden);
      setHeroVisible(heroOnscreen && !document.hidden);
    };
    updatePlayback();
    document.addEventListener('visibilitychange', updatePlayback);

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const target = entry.target;
          target.toggleAttribute('data-offscreen', !entry.isIntersecting);
          // Visible is the resting state. An intersection opts into one entrance.
          if (entry.isIntersecting && target.hasAttribute('data-reveal')) target.setAttribute('data-entered', '');
          if (target === hero) {
            heroOnscreen = entry.isIntersecting;
            updatePlayback();
          }
        }
      }, { threshold: 0.08 });
      for (const region of root.querySelectorAll('[data-reveal], [data-motion-region]')) observer.observe(region);
    }
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', updatePlayback);
    };
  }, [language]);

  useEffect(() => {
    const root = main.current;
    if (!root) return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let frame = 0;
    let card: HTMLElement | null = null;
    const reset = () => {
      cancelAnimationFrame(frame);
      card?.style.removeProperty('--tilt-x');
      card?.style.removeProperty('--tilt-y');
      card = null;
    };
    const move = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tilt]') : null;
      if (target !== card) reset();
      if (!target || event.pointerType === 'touch' || !finePointer.matches) return;
      card = target;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = target.getBoundingClientRect();
        target.style.setProperty('--tilt-x', `${(0.5 - (event.clientY - box.top) / box.height) * 4}deg`);
        target.style.setProperty('--tilt-y', `${((event.clientX - box.left) / box.width - 0.5) * 4}deg`);
      });
    };
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerleave', reset);
    return () => {
      reset();
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerleave', reset);
    };
  }, []);
  return { main, heroVisible };
}
