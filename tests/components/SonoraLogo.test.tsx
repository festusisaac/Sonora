import React from 'react';
import { render } from '@testing-library/react-native';
import { SonoraLogo } from '../../src/components/sonora/Logo';
import { BrandHeader } from '../../src/components/sonora/Primitives';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
  usePathname: () => '/',
}));

describe('SONORA Dialogue logo', () => {
  it('is announced once as "SONORA" (the drawn wordmark is not read letter by letter)', async () => {
    const { getAllByLabelText } = await render(<SonoraLogo />);
    expect(getAllByLabelText('SONORA')).toHaveLength(1);
  });

  it('keeps the app header announced as a SONORA heading', async () => {
    const { getByRole } = await render(<BrandHeader />);
    expect(getByRole('header', { name: 'SONORA' })).toBeTruthy();
  });
});
