import { useEffect, useRef } from 'react';
import QRCodeLib from 'qrcode';

interface QRCodeDisplayProps {
  value: string;
  size?: number;
}

export default function QRCodeDisplay({ value, size = 200 }: QRCodeDisplayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!value || !canvasRef.current) return;

    QRCodeLib.toCanvas(canvasRef.current, value, {
      width: size,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    }).catch((err) => {
      console.error('Error generating QR code:', err);
    });
  }, [value, size]);

  return (
    <div className="p-4 bg-white rounded-lg inline-block">
      <canvas 
        ref={canvasRef} 
        className="block"
      />
    </div>
  );
}
