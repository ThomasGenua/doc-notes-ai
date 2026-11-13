// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './accordion';

afterEach(cleanup);

it('keeps a force-mounted answer in the DOM and puts visibility on its state-bearing element', () => {
  render(<Accordion type="single" collapsible><AccordionItem value="faq">
    <AccordionTrigger>Question</AccordionTrigger>
    <AccordionContent forceMount>Prerendered answer</AccordionContent>
  </AccordionItem></Accordion>);
  const trigger = screen.getByRole('button', { name: 'Question' });
  const panel = screen.getByRole('region', { hidden: true });
  expect(panel.textContent).toBe('Prerendered answer');
  expect(panel.dataset.state).toBe('closed');
  expect(panel.classList.contains('data-[state=closed]:hidden')).toBe(true);
  fireEvent.click(trigger);
  expect(panel.dataset.state).toBe('open');
  expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
  fireEvent.click(trigger);
  expect(panel.dataset.state).toBe('closed');
  expect(panel.textContent).toBe('Prerendered answer');
});

it('does not force the instant-hide rule onto ordinary animated accordions', () => {
  render(<Accordion type="single" defaultValue="faq" collapsible><AccordionItem value="faq">
    <AccordionTrigger>Question</AccordionTrigger><AccordionContent>Answer</AccordionContent>
  </AccordionItem></Accordion>);
  const panel = document.getElementById(screen.getByRole('button').getAttribute('aria-controls')!)!;
  expect(panel.dataset.state).toBe('open');
  expect(panel.classList.contains('data-[state=closed]:hidden')).toBe(false);
});
