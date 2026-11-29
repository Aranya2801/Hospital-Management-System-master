import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import RiskBadge, { riskLevel } from './RiskBadge';

describe('riskLevel', () => {
  test('buckets match the backend overbooking threshold', () => {
    expect(riskLevel(null)).toBe('unknown');
    expect(riskLevel(0.05)).toBe('low');
    expect(riskLevel(0.2)).toBe('medium');
    expect(riskLevel(0.3)).toBe('high');
  });
});

test('renders a percentage', () => {
  render(<RiskBadge value={0.347} />);
  expect(screen.getByText('35%')).toHaveClass('risk-high');
});

test('renders n/a when the ML service was down', () => {
  render(<RiskBadge value={null} />);
  expect(screen.getByText('n/a')).toHaveClass('risk-unknown');
});
