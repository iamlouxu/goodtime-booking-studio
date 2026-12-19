import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'GOODTIME BOOKING STUDIO',
  description: '工作室預約、月曆管理與 Instagram 空檔圖，一處完成。',
  icons: { icon: '/favicon.svg' },
};

const THEME_INIT_SCRIPT = `(function(){try{var p=location.pathname||'',s='owner',m=p.match(/^\\/book\\/([A-Za-z0-9_-]+)/);if(m&&m[1]){s=m[1];}else if(p==='/book'){var q=new URLSearchParams(location.search).get('liff.state');if(q){var c=q.replace(/^\\/+/, '').split(/[/?#]/)[0];if(/^[A-Za-z0-9_-]+$/.test(c))s=c;}}var fh=localStorage.getItem('goodtime_theme_font_href_'+s);if(fh&&fh.indexOf('https://fonts.googleapis.com/')===0&&!document.head.querySelector('link[href="'+fh+'"]')){var l=document.createElement('link');l.rel='stylesheet';l.href=fh;document.head.appendChild(l);}var raw=localStorage.getItem('goodtime_theme_vars_'+s);if(!raw)return;var vars=JSON.parse(raw);if(!vars||typeof vars!=='object')return;var r=document.documentElement.style;for(var k in vars){if(k.indexOf('--')===0&&typeof vars[k]==='string')r.setProperty(k,vars[k]);}}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-Hant" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Noto+Sans+TC:wght@400;500;600;700;800&display=swap"
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
