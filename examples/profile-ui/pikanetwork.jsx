// PikaNetwork Profile UI extension.
//
// Plugin settings:
//   Type:          Profile UI
//   Allowed sites: stats.pika-network.net
//   Configuration: an input option with id "apiKey" (input type: password).
//                  Get a key in-game with /apikey.

const API = 'https://stats.pika-network.net/api';

const MODES = [
  { value: 'bedwars', label: 'BedWars' },
  { value: 'skywars', label: 'SkyWars' },
  { value: 'kitpvp', label: 'KitPvP' },
  { value: 'opfactions', label: 'OP Factions' },
  { value: 'opprison', label: 'OP Prison' },
  { value: 'opskyblock', label: 'OP Skyblock' },
  { value: 'rankedpractice', label: 'Ranked Practice' },
];

/** useFetch with the API key, or nothing while there is no key. */
function usePika(path) {
  const { apiKey } = useOptions();
  // Stats change slowly: reuse a response for 5 minutes to stay far below the API's rate limit.
  return useFetch(apiKey && path ? API + path : null, { headers: { 'X-Api-Key': apiKey }, staleTime: 300000 });
}

/** Shown instead of a view until the user entered an API key. */
function NeedsKey({ children }) {
  const { apiKey } = useOptions();
  if (apiKey) return children;
  return (
    <Empty description="Add your PikaNetwork API key to see stats. Get one in-game with /apikey.">
      <Button type="primary" icon="key" onClick={() => app.openOptions()}>
        Add API key
      </Button>
    </Empty>
  );
}

function Failed({ error, status }) {
  if (status === 404) return <Empty description="This player has never joined PikaNetwork." />;
  if (status === 401 || status === 403)
    return (
      <Empty description="The API key was refused.">
        <Button onClick={() => app.openOptions()}>Change API key</Button>
      </Empty>
    );
  return <Empty description={error.message} />;
}

const lastSeen = (time) => (time ? new Date(time).toLocaleDateString() : 'Unknown');

function Overview({ username }) {
  const { data, error, status, loading } = usePika('/profile/' + encodeURIComponent(username));
  if (loading && !data) return <Loading rows={4} />;
  if (error) return <Failed error={error} status={status} />;
  const profile = data;

  return (
    <Stack gap="middle">
      <Stack direction="horizontal" gap="middle" align="center">
        <PlayerHead name={profile.username} size={56} />
        <Stack gap="none">
          <Title level={4}>{profile.username}</Title>
          <Stack direction="horizontal" gap="small" wrap>
            {profile.ranks.map((rank) => (
              <Tag key={rank.displayName ?? rank} tone="gold">{rank.displayName ?? rank}</Tag>
            ))}
            {profile.clan && <Tag tone="blue" icon="team">{profile.clan.name ?? profile.clan}</Tag>}
          </Stack>
        </Stack>
      </Stack>
      <Grid minWidth={120}>
        <Stat label="Level" value={profile.rank.level} icon="star" tone="gold" />
        <Stat label="Friends" value={profile.friends.length} icon="team" tone="blue" />
        <Stat label="Last seen" value={lastSeen(profile.lastSeen)} icon="clock" tone="gray" />
      </Grid>
      <Progress percent={profile.rank.percentage} label={`Level ${profile.rank.level + 1}`} tone="gold" />
      {profile.friends.length > 0 && (
        <Card title="Friends">
          <Stack direction="horizontal" gap="middle" wrap>
            {profile.friends.slice(0, 30).map((friend) => (
              <PlayerName key={friend.username} name={friend.username} />
            ))}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

function ModeStats({ username }) {
  const [mode, setMode] = useStorage('mode', 'bedwars');
  const user = encodeURIComponent(username);
  const stats = usePika(`/profile/${user}/leaderboard?type=${mode}&interval=total&mode=ALL_MODES`);
  const history = usePika(`/profile/${user}/history?type=${mode}&days=30`);
  const rows = Object.entries(stats.data ?? {})
    .filter(([, stat]) => stat.entries?.length)
    .map(([name, stat]) => ({
      key: name,
      stat: name,
      value: Number(stat.entries[0].value),
      place: '#' + stat.entries[0].place.toLocaleString(),
    }));
  const series = (history.data?.series ?? []).slice(0, 3).map((s) => ({
    name: s.name,
    data: s.points.map((point) => ({ x: point.date, y: point.value })),
  }));

  return (
    <Card title="Game stats" extra={<Select options={MODES} value={mode} onChange={setMode} />}>
      {stats.loading && !stats.data ? (
        <Loading />
      ) : rows.length ? (
        <Stack gap="middle">
          <Table
            columns={[
              { key: 'stat', title: 'Stat' },
              { key: 'value', title: 'Value', align: 'right', sortable: true },
              { key: 'place', title: 'Place', align: 'right' },
            ]}
            rows={rows}
            pageSize={8}
          />
          {series.length > 0 && <Chart type="line" series={series} height={120} />}
        </Stack>
      ) : (
        <Empty description="No stats in this mode yet." />
      )}
    </Card>
  );
}

function Player({ username }) {
  return (
    <NeedsKey>
      <Stack gap="large">
        <Overview username={username} />
        <ModeStats username={username} />
      </Stack>
    </NeedsKey>
  );
}

function Leaderboard() {
  const [mode, setMode] = useStorage('boardMode', 'bedwars');
  const [period, setPeriod] = useStorage('boardPeriod', 'weekly');
  const board = usePika(`/leaderboards?type=${mode}&stat=wins&interval=${period}&mode=ALL_MODES&limit=10`);
  const rows = (board.data?.entries ?? []).map((entry) => ({
    key: entry.id,
    place: entry.place,
    player: <PlayerName name={entry.id} />,
    clan: entry.clan ?? '',
    wins: Number(entry.value),
  }));

  return (
    <Card
      title="Top wins"
      extra={
        <Stack direction="horizontal" gap="small">
          <Select options={MODES} value={mode} onChange={setMode} />
          <Segmented options={['weekly', 'monthly', 'total']} value={period} onChange={setPeriod} />
        </Stack>
      }
    >
      {board.loading && !board.data ? (
        <Loading rows={5} />
      ) : board.error ? (
        <Failed error={board.error} status={board.status} />
      ) : (
        <Table
          columns={[
            { key: 'place', title: '#', width: 48 },
            { key: 'player', title: 'Player' },
            { key: 'clan', title: 'Clan' },
            { key: 'wins', title: 'Wins', align: 'right' },
          ]}
          rows={rows}
          pageSize={false}
        />
      )}
    </Card>
  );
}

function AccountLevel({ username }) {
  const { data } = usePika('/profile/' + encodeURIComponent(username));
  return <Stat label={username} value={data?.rank?.level ?? '–'} icon="star" tone="gold" />;
}

function Dashboard() {
  const online = useBots().filter((bot) => bot.status === 'connected' && !bot.minecraft);
  return (
    <NeedsKey>
      <Grid minWidth={320}>
        <Leaderboard />
        <Card title="Online accounts">
          {online.length ? (
            <Grid minWidth={140}>
              {online.slice(0, 12).map((bot) => (
                <AccountLevel key={bot.username} username={bot.username} />
              ))}
            </Grid>
          ) : (
            <Empty description="No bots online." />
          )}
        </Card>
      </Grid>
    </NeedsKey>
  );
}

const COMMANDS = ['/bal', '/stats', '/kit', '/spawn'];

function Bot({ username }) {
  return (
    <Stack gap="large">
      <Card title="Quick commands">
        <Stack direction="horizontal" gap="small" wrap>
          {COMMANDS.map((command) => (
            <Button key={command} onClick={() => app.chat(username, command)}>
              {command}
            </Button>
          ))}
        </Stack>
      </Card>
      <NeedsKey>
        <Overview username={username} />
      </NeedsKey>
    </Stack>
  );
}

export default defineExtension({ player: Player, dashboard: Dashboard, bot: Bot });
