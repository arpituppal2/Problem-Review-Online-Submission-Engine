import { useEffect, useState } from 'react';
import { getDeviceMode, syncDeviceModeAttributes } from './deviceMode.js';

export function useDeviceMode() {
  const [deviceMode, setDeviceMode] = useState(getDeviceMode);

  useEffect(() => {
    syncDeviceModeAttributes(deviceMode);

    const onResize = () => {
      const next = getDeviceMode();
      setDeviceMode((prev) => {
        if (prev !== next) {
          syncDeviceModeAttributes(next);
          return next;
        }
        return prev;
      });
    };

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [deviceMode]);

  const isPhone = deviceMode.startsWith('phone');
  const isTablet = deviceMode.startsWith('tablet');
  const isLaptop = deviceMode === 'laptop';
  const isHorizontal = deviceMode.includes('horizontal') || deviceMode === 'laptop';
  const isVertical = deviceMode.includes('vertical');

  return {
    deviceMode,
    isPhone,
    isTablet,
    isLaptop,
    isHorizontal,
    isVertical,
  };
}

export default useDeviceMode;
