import type {NextConfig} from 'next';

const nextConfig: NextConfig = {
  // The packaged Electron app ships only .next/standalone (traced runtime files) instead of all node_modules.
  output: 'standalone',
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'cdn.myanimelist.net',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 's4.anilist.co',
        port: '',
        pathname: '/**',
      }
    ],
  },
};

export default nextConfig;
