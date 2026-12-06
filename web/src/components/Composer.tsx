import { useEffect, useState } from 'react';
import { FileOutlined, PictureOutlined } from '@ant-design/icons';
import { Button, Checkbox, Input, Modal, Select, Tooltip, Upload, message } from 'antd';
import { api, errorMessage } from '../api/client';
import { t } from '../locales';
import type { ModelOption } from '../api/types';

export interface ComposerPayload {
  prompt: string;
  model: string;
  // 多模型对比时携带 2-4 个模型
  models?: string[];
  attachmentIds: string[];
  referenceNodeIds: string[];
}

interface UploadedAttachment {
  id: string;
  filename: string;
  mimeType: string;
}

interface ReferenceChip {
  id: string;
  label: string;
}

interface ComposerProps {
  models: ModelOption[];
  onSubmit: (payload: ComposerPayload) => Promise<void>;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  references?: ReferenceChip[];
  onRemoveReference?: (id: string) => void;
}

export default function Composer({
  models,
  onSubmit,
  placeholder,
  disabled,
  compact,
  references = [],
  onRemoveReference,
}: ComposerProps) {
  const [text, setText] = useState('');
  const [model, setModel] = useState('');
  const [attachments, setAttachments] = useState<UploadedAttachment[]>([]);
  // 记录当前上传类型，便于两个入口分别显示加载状态
  const [uploadingType, setUploadingType] = useState<'file' | 'image' | null>(null);
  const uploading = uploadingType !== null;
  const [submitting, setSubmitting] = useState(false);
  // 对比模式：已确认的模型集合与弹窗中的临时选择
  const [compareModels, setCompareModels] = useState<string[]>([]);
  const [compareDraft, setCompareDraft] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const comparing = compareModels.length >= 2;

  useEffect(() => {
    if (!model && models.length) {
      setModel(models[0].id);
    }
  }, [models, model]);

  const uploadFile = async (type: 'file' | 'image', options: any) => {
    setUploadingType(type);
    try {
      const form = new FormData();
      form.append('file', options.file);
      const result = await api<UploadedAttachment>('/api/uploads', { method: 'POST', body: form });
      setAttachments((prev) => [...prev, result]);
      options.onSuccess?.(result);
    } catch (error) {
      message.error(errorMessage(error));
      options.onError?.(error);
    } finally {
      setUploadingType(null);
    }
  };

  const submit = async () => {
    if (disabled || submitting || uploading) return;
    const prompt = text.trim();
    if (!prompt && attachments.length === 0) return;
    const targetModel = comparing ? compareModels[0] : model;
    if (!targetModel) {
      message.warning(t('composer.modelRequired'));
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        prompt,
        model: targetModel,
        models: comparing ? compareModels : undefined,
        attachmentIds: attachments.map((item) => item.id),
        referenceNodeIds: references.map((item) => item.id),
      });
      setText('');
      setAttachments([]);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const openCompare = () => {
    // 首次打开默认选前两个模型，减少操作
    setCompareDraft(compareModels.length > 0 ? compareModels : models.slice(0, 2).map((item) => item.id));
    setCompareOpen(true);
  };

  const confirmCompare = () => {
    if (compareDraft.length < 2 || compareDraft.length > 4) {
      message.warning(t('composer.compareCountInvalid'));
      return;
    }
    setCompareModels(compareDraft);
    setCompareOpen(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  };

  const canSend =
    !disabled &&
    !uploading &&
    Boolean(comparing ? compareModels[0] : model) &&
    (text.trim().length > 0 || attachments.length > 0);

  return (
    <div className={`composer ${compact ? 'composer-compact' : ''} ${disabled ? 'is-disabled' : ''}`}>
      {references.length > 0 && (
        <div className="composer-references">
          {references.map((item) => (
            <span key={item.id} className="reference-chip" title={item.label}>
              {t('composer.referenceChip', { label: item.label })}
              {onRemoveReference && (
                <button type="button" onClick={() => onRemoveReference(item.id)}>
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {attachments.length > 0 && (
        <div className="composer-attachments">
          {attachments.map((item) => (
            <span key={item.id} className="attachment-chip">
              {item.filename}
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((entry) => entry.id !== item.id))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <Input.TextArea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        autoSize={{ minRows: compact ? 1 : 2, maxRows: 8 }}
        variant="borderless"
        className="composer-input"
      />

      <div className="composer-actions">
        <div className="composer-left">
          <Tooltip title={t('composer.pickFile')}>
            <Upload
              showUploadList={false}
              customRequest={(options) => uploadFile('file', options)}
              disabled={disabled || uploading}
            >
              <Button
                type="text"
                shape="circle"
                icon={<FileOutlined />}
                loading={uploadingType === 'file'}
                disabled={disabled || uploading}
                aria-label={t('composer.pickFile')}
              />
            </Upload>
          </Tooltip>
          <Tooltip title={t('composer.pickImage')}>
            <Upload
              showUploadList={false}
              customRequest={(options) => uploadFile('image', options)}
              accept="image/*"
              disabled={disabled || uploading}
            >
              <Button
                type="text"
                shape="circle"
                icon={<PictureOutlined />}
                loading={uploadingType === 'image'}
                disabled={disabled || uploading}
                aria-label={t('composer.pickImage')}
              />
            </Upload>
          </Tooltip>
          {comparing ? (
            <span className="compare-chip">
              {t('composer.compareChip', { count: compareModels.length })}
              <button type="button" onClick={() => setCompareModels([])}>
                ×
              </button>
            </span>
          ) : (
            <Select
              value={model || undefined}
              onChange={setModel}
              options={models.map((item) => ({ value: item.id, label: item.label }))}
              placeholder={t('composer.modelPlaceholder')}
              variant="borderless"
              className="composer-model"
              popupMatchSelectWidth={false}
              loading={models.length === 0}
            />
          )}
          <Button type="text" onClick={openCompare} disabled={disabled || models.length < 2}>
            {t('composer.compare')}
          </Button>
        </div>
        <Button type="primary" onClick={submit} loading={submitting} disabled={!canSend}>
          {t('composer.send')}
        </Button>
      </div>

      <Modal
        title={t('composer.compareTitle')}
        open={compareOpen}
        onCancel={() => setCompareOpen(false)}
        onOk={confirmCompare}
        okText={t('composer.compareOk')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: compareDraft.length < 2 || compareDraft.length > 4 }}
      >
        <p className="compare-tip">{t('composer.compareTip')}</p>
        <Checkbox.Group
          value={compareDraft}
          onChange={(values) => setCompareDraft(values as string[])}
        >
          <div className="compare-options">
            {models.map((item) => (
              <Checkbox key={item.id} value={item.id}>
                {item.label}
              </Checkbox>
            ))}
          </div>
        </Checkbox.Group>
      </Modal>
    </div>
  );
}