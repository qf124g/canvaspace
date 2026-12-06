import { useState } from 'react';
import { Button, Form, Input, Segmented, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import { t } from '../locales';
import { useAuth, type User } from '../auth';

type Mode = 'login' | 'register';

interface FormValues {
  email: string;
  password: string;
  name?: string;
}

export default function Login() {
  const [mode, setMode] = useState<Mode>('login');
  const [loading, setLoading] = useState(false);
  const { setUser } = useAuth();
  const navigate = useNavigate();

  const onFinish = async (values: FormValues) => {
    setLoading(true);
    try {
      const result = await api<{ user: User }>(`/api/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify(values),
      });
      setUser(result.user);
      navigate('/', { replace: true });
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-logo">{t('brand.name')}</div>
          <p className="login-subtitle">{t('login.subtitle')}</p>
        </div>

        <Segmented
          block
          value={mode}
          onChange={(value) => setMode(value as Mode)}
          options={[
            { label: t('login.tabLogin'), value: 'login' },
            { label: t('login.tabRegister'), value: 'register' },
          ]}
        />

        <Form<FormValues> layout="vertical" onFinish={onFinish} requiredMark={false} className="login-form">
          {mode === 'register' && (
            <Form.Item label={t('login.nameLabel')} name="name">
              <Input placeholder={t('login.namePlaceholder')} />
            </Form.Item>
          )}
          <Form.Item
            label={t('login.emailLabel')}
            name="email"
            rules={[
              { required: true, message: t('login.emailRequired') },
              { type: 'email', message: t('login.emailInvalid') },
            ]}
          >
            <Input placeholder={t('login.emailPlaceholder')} autoComplete="email" />
          </Form.Item>
          <Form.Item
            label={t('login.passwordLabel')}
            name="password"
            rules={[
              { required: true, message: t('login.passwordRequired') },
              { min: 6, message: t('login.passwordMin') },
            ]}
          >
            <Input.Password
              placeholder={t('login.passwordPlaceholder')}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading} className="login-submit">
            {mode === 'login' ? t('login.submit') : t('login.submitRegister')}
          </Button>
        </Form>
      </div>
    </div>
  );
}