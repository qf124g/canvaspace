import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import { getAntdLocale } from './locales';
import App from './App';
import { AuthProvider } from './auth';
import '@xyflow/react/dist/style.css';
import 'antd/dist/reset.css';
import './index.css';

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider
    locale={getAntdLocale()}
    theme={{
      token: {
        colorPrimary: '#4f46e5',
        colorInfo: '#4f46e5',
        borderRadius: 10,
        colorBgLayout: '#f4f6fc',
        colorText: '#1b2440',
        colorTextSecondary: '#6a7590',
        fontFamily:
          '-apple-system, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif',
      },
      components: {
        Button: { controlHeight: 36, fontWeight: 500 },
        Input: { controlHeight: 36 },
        Segmented: { itemSelectedBg: '#ffffff' },
      },
    }}
  >
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </ConfigProvider>,
);