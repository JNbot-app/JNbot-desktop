import type { MinecraftProjectPanelData } from 'renderer/components/other/botSideBar/panelTabs';
import { useEffect, useMemo, useState } from 'react';
import {
  BookOutlined,
  BugOutlined,
  CheckOutlined,
  DownloadOutlined,
  GithubOutlined,
  GlobalOutlined,
  HeartOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Avatar,
  Button,
  Empty,
  Flex,
  Image,
  Select,
  Skeleton,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import type { Project } from '@xmcl/modrinth';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import type {
  MinecraftServerPluginProject,
  MinecraftServerPluginVersion,
} from '../../../../common/minecraftServers';
import useAppApi from '../../../hooks/useAppApi';
import { modProject } from '../modrinthCache';

const MinecraftProjectPanel = ({
  data,
}: {
  data: MinecraftProjectPanelData;
}) => {
  const { message } = useAppApi();
  const { token } = theme.useToken();
  // Launcher mods come from the session cache, so a seen mod opens at once.
  const [project, setProject] = useState<Project | MinecraftServerPluginProject | undefined>(
    () => (data.kind === 'launcher' ? modProject(data.modInfo.projectId).value : undefined),
  );
  const [loading, setLoading] = useState(!project);
  const [actionLoading, setActionLoading] = useState(false);
  const [active, setActive] = useState(
    data.kind === 'launcher' ? data.isActive : Boolean(data.installedVersionId),
  );
  const [selectedVersionId, setSelectedVersionId] = useState<string>();

  const initiallyActive =
    data.kind === 'launcher' ? data.isActive : Boolean(data.installedVersionId);
  useEffect(() => setActive(initiallyActive), [initiallyActive]);
  // Refetch only when the project changes, not on every new `data` object.
  const projectKey =
    data.kind === 'launcher'
      ? data.modInfo.projectId
      : `${data.serverId}:${data.projectId}`;

  useEffect(() => {
    let cancelled = false;
    const request: Promise<Project | MinecraftServerPluginProject> =
      data.kind === 'launcher'
        ? modProject(data.modInfo.projectId).promise
        : window.ipcRenderer.get('MC_SERVER_PLUGIN_PROJECT', {
            id: data.serverId,
            projectId: data.projectId,
          });

    void request
      .then((loaded: Project | MinecraftServerPluginProject) => {
        if (cancelled) return;
        setProject(loaded);
        if ('versions' in loaded && Array.isArray(loaded.versions)) {
          const versions = loaded.versions as MinecraftServerPluginVersion[];
          setSelectedVersionId(
            data.kind === 'server-plugin' && data.installedVersionId
              ? data.installedVersionId
              : versions.find((version) => version.versionType === 'release')
                  ?.id ?? versions[0]?.id,
          );
        }
      })
      .catch((error) => {
        if (!cancelled) message.error(errorText(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectKey]);

  const view = useMemo(() => normalizeProject(project), [project]);
  const selectedVersion =
    data.kind === 'server-plugin' && project && 'versions' in project
      ? (project.versions as MinecraftServerPluginVersion[]).find(
          (version) => version.id === selectedVersionId,
        )
      : undefined;

  const runLauncherAction = async () => {
    if (data.kind !== 'launcher') return;
    const next = !active;
    setActive(next);
    try {
      if (next) await data.onAdd();
      else await data.onRemove();
    } catch {
      setActive(!next); // the caller reports the error
    }
  };

  const installPlugin = async () => {
    if (data.kind !== 'server-plugin') return;
    setActionLoading(true);
    try {
      await data.onInstall(selectedVersionId);
      setActive(true);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) return <Skeleton active avatar paragraph={{ rows: 12 }} />;
  if (!view) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="Project details could not be loaded"
      />
    );
  }

  const requiredDependencies =
    selectedVersion?.dependencies.filter(
      (dependency) => dependency.type === 'required',
    ).length ?? 0;

  const action =
    data.kind === 'launcher' ? (
      data.canManage && (
        <Button
          type={active ? 'default' : 'primary'}
          icon={active ? <CheckOutlined /> : <PlusOutlined />}
          onClick={() => void runLauncherAction()}
        >
          {active ? 'Added' : 'Add'}
        </Button>
      )
    ) : (
      <Button
        type="primary"
        icon={<DownloadOutlined />}
        loading={actionLoading}
        disabled={
          !selectedVersionId ||
          (active && data.installedVersionId === selectedVersionId)
        }
        onClick={() => void installPlugin()}
      >
        {active ? 'Update' : 'Install'}
      </Button>
    );

  return (
    <Flex vertical gap={token.margin}>
      {view.featuredImage && (
        <Image
          preview={false}
          src={view.featuredImage}
          alt=""
          height={160}
          style={{ width: '100%', objectFit: 'cover', borderRadius: token.borderRadiusLG }}
        />
      )}

      <Flex align="center" gap={token.marginSM}>
        <Avatar
          shape="square"
          size={56}
          src={view.iconUrl}
          style={{ flexShrink: 0, background: token.colorFillSecondary }}
        >
          {view.title.slice(0, 1)}
        </Avatar>
        <Flex vertical style={{ flex: 1, minWidth: 0 }}>
          <Typography.Title level={4} ellipsis style={{ margin: 0 }}>
            {view.title}
          </Typography.Title>
          <Flex gap={token.marginSM} style={{ color: token.colorTextSecondary, fontSize: token.fontSizeSM }}>
            {typeof view.downloads === 'number' && (
              <span>
                <DownloadOutlined /> {compact.format(view.downloads)}
              </span>
            )}
            {typeof view.followers === 'number' && (
              <span>
                <HeartOutlined /> {compact.format(view.followers)}
              </span>
            )}
          </Flex>
        </Flex>
        {action}
      </Flex>

      <Typography.Text type="secondary">{view.description}</Typography.Text>

      {data.kind === 'server-plugin' && project && 'versions' in project && (
        <>
          <Select
            value={selectedVersionId}
            onChange={setSelectedVersionId}
            options={(project.versions as MinecraftServerPluginVersion[]).map(
              (version) => ({
                value: version.id,
                label: `${version.versionNumber} · ${version.versionType}`,
              }),
            )}
          />
          {requiredDependencies > 0 && (
            <Alert
              type="info"
              showIcon
              title={`${requiredDependencies} required ${
                requiredDependencies === 1 ? 'dependency' : 'dependencies'
              } will be managed automatically`}
            />
          )}
        </>
      )}

      {(view.categories.length > 0 || view.links.length > 0) && (
        <Flex align="center" justify="space-between" gap={token.marginSM} wrap>
          <Flex gap={token.marginXXS} wrap>
            {view.categories.map((category) => (
              <Tag key={category} bordered={false} style={{ margin: 0 }}>
                {category}
              </Tag>
            ))}
          </Flex>
          <Flex>
            {view.links.map((link) => (
              <Tooltip key={link.url} title={link.label}>
                <Button
                  type="text"
                  size="small"
                  aria-label={link.label}
                  icon={link.icon}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              </Tooltip>
            ))}
          </Flex>
        </Flex>
      )}

      {view.body && (
        <Typography
          style={{
            overflowWrap: 'anywhere',
            paddingTop: token.padding,
            borderTop: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeRaw, rehypeSanitize]}
            components={markdownComponents}
          >
            {view.body}
          </ReactMarkdown>
        </Typography>
      )}

      {view.gallery.length > 0 && (
        <Image.PreviewGroup>
          <Flex wrap gap="small">
            {view.gallery.map((image) => (
              <Image
                key={image}
                src={image}
                width="calc(50% - 4px)"
                height={100}
                style={{ objectFit: 'cover', borderRadius: token.borderRadius }}
              />
            ))}
          </Flex>
        </Image.PreviewGroup>
      )}
    </Flex>
  );
};

const compact = new Intl.NumberFormat(undefined, { notation: 'compact' });

/** Descriptions mix markdown and HTML; keep images inside the panel and links external. */
const markdownComponents = {
  img: ({ node: _node, ...props }: JSX.IntrinsicElements['img'] & { node?: unknown }) => (
    <img {...props} alt={props.alt ?? ''} style={{ maxWidth: '100%', height: 'auto' }} />
  ),
  a: ({ node: _node, ...props }: JSX.IntrinsicElements['a'] & { node?: unknown }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" />
  ),
};

const normalizeProject = (project?: Project | MinecraftServerPluginProject) => {
  if (!project) return undefined;
  if ('projectId' in project) {
    return {
      title: project.name,
      description: project.description,
      body: project.body,
      iconUrl: project.iconUrl,
      typeLabel: 'Server plugin',
      downloads: project.downloads,
      followers: undefined,
      categories: [] as string[],
      featuredImage: undefined,
      gallery: [] as string[],
      links: [] as Array<{ url: string; label: string; icon: JSX.Element }>,
    };
  }

  const links = [
    project.source_url
      ? {
          url: project.source_url,
          label: 'Source',
          icon: <GithubOutlined />,
        }
      : undefined,
    project.issues_url
      ? { url: project.issues_url, label: 'Issues', icon: <BugOutlined /> }
      : undefined,
    project.wiki_url
      ? { url: project.wiki_url, label: 'Wiki', icon: <BookOutlined /> }
      : undefined,
    project.discord_url
      ? {
          url: project.discord_url,
          label: 'Discord',
          icon: <GlobalOutlined />,
        }
      : undefined,
  ].filter(
    (
      link,
    ): link is {
      url: string;
      label: string;
      icon: JSX.Element;
    } => Boolean(link),
  );

  return {
    title: project.title,
    description: project.description,
    body: project.body,
    iconUrl: project.icon_url,
    typeLabel: project.project_type,
    downloads: project.downloads,
    followers: project.followers,
    categories: project.categories,
    featuredImage: project.gallery?.find((item) => item.featured)?.url,
    gallery: project.gallery?.map((item) => item.url) ?? [],
    links,
  };
};

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export default MinecraftProjectPanel;
