import { useState } from 'react';
import { Button, Form, Input, Segmented, message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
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
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-logo">Loop Canvas</div>
          <p className="login-subtitle">把一次对话展开成一张可以生长的画布</p>
        </div>

        <Segmented
          block
          value={mode}
          onChange={(value) => setMode(value as Mode)}
          options={[
            { label: '登录', value: 'login' },
            { label: '注册', value: 'register' },
          ]}
        />

        <Form<FormValues> layout="vertical" onFinish={onFinish} requiredMark={false} className="login-form">
          {mode === 'register' && (
            <Form.Item label="昵称" name="name">
              <Input placeholder="可选" />
            </Form.Item>
          )}
          <Form.Item
            label="邮箱"
            name="email"
            rules={[
              { required: true, message: '请输入邮箱' },
              { type: 'email', message: '邮箱格式不正确' },
            ]}
          >
            <Input placeholder="you@example.com" autoComplete="email" />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[
              { required: true, message: '请输入密码' },
              { min: 6, message: '密码至少 6 位' },
            ]}
          >
            <Input.Password
              placeholder="至少 6 位"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading} className="login-submit">
            {mode === 'login' ? '登录' : '注册并登录'}
          </Button>
        </Form>
      </div>
    </div>
  );
}