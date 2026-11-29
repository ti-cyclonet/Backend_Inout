import { BadRequestException } from '@nestjs/common';
import { normalizeVideoUrl, parseVideoUrl } from './product-video';

describe('Video del producto (enlace)', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s', 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['youtube.com/shorts/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://m.youtube.com/embed/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://vimeo.com/76979871', 'vimeo', '76979871', 'https://vimeo.com/76979871'],
    ['https://player.vimeo.com/video/76979871?h=1', 'vimeo', '76979871', 'https://vimeo.com/76979871'],
    ['https://www.tiktok.com/@graciamoda/video/7301234567890123456?lang=es', 'tiktok', '7301234567890123456', 'https://www.tiktok.com/@graciamoda/video/7301234567890123456'],
    ['https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=xyz', 'instagram', 'C1a2B3c4D5e', 'https://www.instagram.com/reel/C1a2B3c4D5e/'],
    ['https://instagram.com/p/C1a2B3c4D5e/', 'instagram', 'C1a2B3c4D5e', 'https://www.instagram.com/p/C1a2B3c4D5e/'],
  ])('reconoce %s', (raw, provider, id, url) => {
    expect(parseVideoUrl(raw)).toEqual({ provider, id, url });
  });

  it.each([
    'https://evil.example.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=corto',
    'javascript:alert(1)',
    'https://vimeo.com/channels/staffpicks',
    'https://vm.tiktok.com/ZMabc/',
    'no es un enlace',
  ])('rechaza %s', (raw) => {
    expect(parseVideoUrl(raw)).toBeNull();
  });

  it('normalizeVideoUrl: undefined no cambia, vacío borra, inválido falla', () => {
    expect(normalizeVideoUrl(undefined)).toBeUndefined();
    expect(normalizeVideoUrl('')).toBeNull();
    expect(normalizeVideoUrl(null)).toBeNull();
    expect(normalizeVideoUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(() => normalizeVideoUrl('https://example.com/video.mp4')).toThrow(BadRequestException);
  });
});
