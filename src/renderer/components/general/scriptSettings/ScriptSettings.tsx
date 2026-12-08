import type { FC } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  useSettingsStore,
  updateScriptSettings,
  selectSettings,
} from '../../../redux/settings';
import type {
  ScriptSettingProps,
  ScriptSettingsSection,
} from './ScriptSettingsProps.d';
import Option, { type OptionKinds } from './SettingOptions/Option';
import { Collapse, Flex, Form, Input, Tabs, Typography, theme } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { presetValues } from '../../../../common/pluginPresets';

const ScriptSettings: FC<{
  /** Option schema, grouped into collapsible sections. */
  options: ScriptSettingsSection[] | null;
  /** Storage key in `settings.scripts` — always the plugin id. */
  scriptName: string;
  className?: string;
  /**
   * Field-keyed error messages raised by `script.optionError(...)`. Each
   * matching field renders with AntD error styling and the message below.
   */
  errors?: Record<string, string>;
  /** Called when a user changes a field, so the caller can drop the error. */
  onClearError?: (field: string) => void;
  /**
   * Laid out for people new to the app (simple mode): bigger fields, help
   * written under each option, and one section at a time behind tabs, the
   * ones the plugin folds away last.
   */
  friendly?: boolean;
  /** Other inputs for some option types, e.g. simple mode's account grids. */
  kinds?: OptionKinds;
}> = ({ options: sections, scriptName, className, errors, onClearError, friendly, kinds }) => {
  const settings = useSettingsStore(selectSettings);
  const [form] = Form.useForm();

  const sourceSettings = useMemo(
    () => presetValues(settings.scripts?.[scriptName]),
    [settings, scriptName],
  );

  const optionById = useMemo(() => {
    const map: Record<string, ScriptSettingProps> = {};
    for (const section of sections ?? []) {
      for (const option of section.options) {
        map[option.id] = option;
      }
    }
    return map;
  }, [sections]);

  const getDependencyKey = useCallback(
    (option: ScriptSettingProps) => {
      const dependencyFieldId = option.valueByFieldId;
      if (!dependencyFieldId) return undefined;

      const dependencyOption = optionById[dependencyFieldId];
      if (!dependencyOption) return undefined;

      const dependencyValue =
        sourceSettings[dependencyOption.id] ?? dependencyOption.defaultValue;
      if (
        dependencyValue === undefined ||
        dependencyValue === null ||
        dependencyValue === ''
      ) {
        return undefined;
      }

      return String(dependencyValue).toLowerCase();
    },
    [optionById, sourceSettings],
  );

  // Reverse index: field id -> options that derive their value from it.
  const dependentsByFieldId = useMemo(() => {
    const map: Record<string, ScriptSettingProps[]> = {};
    for (const section of sections ?? []) {
      for (const option of section.options) {
        if (option.valueByFieldId) {
          (map[option.valueByFieldId] ??= []).push(option);
        }
      }
    }
    return map;
  }, [sections]);

  const getSettingValue = useCallback(
    (option: ScriptSettingProps) => {
      const dependencyKey = getDependencyKey(option);

      const storedValue = sourceSettings[option.id];

      if (dependencyKey) {
        if (
          storedValue &&
          typeof storedValue === 'object' &&
          !Array.isArray(storedValue)
        ) {
          return storedValue[dependencyKey] !== undefined
            ? storedValue[dependencyKey]
            : option.defaultValue;
        }
      }
      return storedValue !== undefined ? storedValue : option.defaultValue;
    },
    [getDependencyKey, sourceSettings],
  );

  const onChange = useCallback(
    (value: any, option: ScriptSettingProps) => {
      form.setFields([{ name: option.id, errors: [] }]);
      onClearError?.(option.id);

      const dependencyKey = getDependencyKey(option);

      if (dependencyKey) {
        if (sourceSettings[option.id]?.[dependencyKey] === value) return;

        updateScriptSettings({
          optionId: option.id,
          value: { [dependencyKey]: value },
          scriptName,
        });
      } else {
        if (sourceSettings[option.id] === value) return;

        updateScriptSettings({ optionId: option.id, value, scriptName });
      }

      // Re-sync any fields that key their value off the field that just
      // changed. The AntD form store controls these inputs, so refreshing
      // redux isn't enough — we push the value for the new dependency key
      // directly into the store, touching only the dependent fields.
      const dependents = dependentsByFieldId[option.id];
      if (dependents?.length) {
        const newKey =
          value === undefined || value === null || value === ''
            ? undefined
            : String(value).toLowerCase();

        form.setFields(
          dependents.map((dependent) => {
            const stored = sourceSettings[dependent.id];
            let next = dependent.defaultValue;
            if (
              newKey &&
              stored &&
              typeof stored === 'object' &&
              !Array.isArray(stored) &&
              stored[newKey] !== undefined
            ) {
              next = stored[newKey];
            }
            return { name: dependent.id, value: next };
          }),
        );
      }
    },
    [
      scriptName,
      sourceSettings,
      getDependencyKey,
      onClearError,
      form,
      dependentsByFieldId,
    ],
  );

  const optionValues = useMemo(() => {
    const obj: Record<string, any> = {};
    for (const section of sections ?? []) {
      for (const option of section.options) {
        obj[option.id] = getSettingValue(option);
      }
    }
    return obj;
  }, [sections, getSettingValue]);

  const { token } = theme.useToken();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const optionCount = useMemo(
    () => (sections ?? []).reduce((n, s) => n + s.options.length, 0),
    [sections],
  );
  const matches = useCallback(
    (option: ScriptSettingProps) =>
      !term ||
      option.label.toLowerCase().includes(term) ||
      (option.tooltip?.toLowerCase().includes(term) ?? false),
    [term],
  );
  const [activeSections, setActiveSections] = useState<string[]>(() =>
    (sections ?? []).filter((s) => !s.collapsed).map((s) => s.name),
  );
  // Friendly: the open tab; folded sections come after the rest.
  const tabs = useMemo(() => [...(sections ?? []).filter((s) => !s.collapsed), ...(sections ?? []).filter((s) => s.collapsed)], [sections]);
  const [tab, setTab] = useState(() => tabs[0]?.name);

  // Push errors into the Form, expand sections that contain errored fields,
  // and scroll the first error into view.
  useEffect(() => {
    if (!sections || !errors) return;
    const entries = Object.entries(errors);
    if (entries.length === 0) return;

    const sectionsToOpen = sections
      .filter((s) => s.options.some((o) => errors[o.id]))
      .map((s) => s.name);
    // Friendly: show the tab with the first problem.
    if (friendly && sectionsToOpen[0]) setTab(sectionsToOpen[0]);

    if (sectionsToOpen.length > 0) {
      setActiveSections((prev) =>
        Array.from(new Set([...prev, ...sectionsToOpen])),
      );
    }

    const firstField = entries[0]?.[0];
    if (firstField) {
      setTimeout(() => {
        try {
          form.scrollToField(firstField, {
            behavior: 'smooth',
            block: 'center',
          });
        } catch {
          /* ignore */
        }
      }, 250);
    }

    setTimeout(() => {
      form.setFields(
        entries.map(([name, message]) => ({ name, errors: [message] })),
      );
    }, 250);
  }, [errors, form, sections, friendly]);

  if (!sections) return null;

  const visible = (option: ScriptSettingProps) =>
    (!option.visible || option.visible(sourceSettings)) && matches(option);
  const shownSections = term ? sections.filter((s) => s.options.some(visible)) : sections;
  // Friendly: one section per tab; a search keeps only the tabs with matches.
  const tabsShown = term ? tabs.filter((s) => shownSections.includes(s)) : tabs;
  const current = tabsShown.find((s) => s.name === tab) ?? tabsShown[0];

  const renderSection = (section: ScriptSettingsSection) => (
    <div className={section.className}>
      {section.options.map((option) => {
        if (!visible(option)) return null;

        const resolvedOption =
          'options' in option && typeof option.options === 'function'
            ? {
                ...option,
                options: option.options(settings) as any,
              }
            : option;

        const control = (
          <Option
            key={resolvedOption.id}
            option={friendly && resolvedOption.tooltip ? { ...resolvedOption, tooltip: undefined } : resolvedOption}
            onChange={onChange}
            value={getSettingValue(resolvedOption)}
            kinds={kinds}
          />
        );
        // Help reads under the option instead of hiding behind a "?".
        return friendly && resolvedOption.tooltip ? (
          <div key={resolvedOption.id} className="sp-option">
            {control}
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: token.marginLG }}>
              {resolvedOption.tooltip}
            </Typography.Text>
          </div>
        ) : (
          control
        );
      })}
    </div>
  );

  const search = optionCount > 8 && (
    <Input
      allowClear
      prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
      placeholder="Find an option"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      style={friendly ? { width: 200 } : undefined}
    />
  );

  if (friendly) {
    const needsFix = (section: ScriptSettingsSection) => section.options.some((o) => errors?.[o.id]);
    return (
      <Form form={form} layout="vertical" size="large" initialValues={optionValues}>
        {tabs.length > 1 ? (
          <Tabs
            activeKey={current?.name}
            onChange={setTab}
            tabBarExtraContent={search || undefined}
            items={tabsShown.map((section) => ({
              key: section.name,
              label: (
                <Flex align="center" gap={6}>
                  {section.name}
                  {needsFix(section) && (
                    <span aria-label="Needs a fix" style={{ width: 8, height: 8, borderRadius: '50%', background: token.colorError }} />
                  )}
                </Flex>
              ),
              // Room for a few options, so switching tabs doesn't make the sheet jump. The gap above
              // isn't tabBarStyle: AntD copies that onto the overflow button too, knocking it off centre.
              children: <div style={{ minHeight: 220, paddingTop: token.marginXS }}>{renderSection(section)}</div>,
            }))}
          />
        ) : (
          <Flex vertical gap={token.marginLG}>
            {search}
            {tabs[0] && renderSection(tabs[0])}
          </Flex>
        )}
      </Form>
    );
  }

  return (
    <Flex vertical gap={token.marginSM} style={{ height: '100%' }}>
      {/* Long option lists get a search; matching sections open while searching. */}
      {search}
      <Form form={form} layout="vertical" initialValues={optionValues}>
        <Collapse
          className={className}
          style={{ width: '100%' }}
          activeKey={term ? shownSections.map((s) => s.name) : activeSections}
          onChange={(keys) => {
            if (!term) setActiveSections(Array.isArray(keys) ? keys : [keys]);
          }}
          items={shownSections.map((section) => ({
            label: section.name,
            key: section.name,
            className: section.className,
            children: renderSection(section),
          }))}
        />
      </Form>
    </Flex>
  );
};

export default ScriptSettings;
