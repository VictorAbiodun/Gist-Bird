import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/welcome', '/rules'],
        disallow: [
          '/chat',
          '/chats',
          '/me',
          '/settings',
          '/paper',
          '/flight',
          '/inbox',
          '/sent',
          '/notifications',
          '/report',
          '/api',
        ],
      },
    ],
  };
}
