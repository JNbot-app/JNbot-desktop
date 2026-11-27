import type { FC } from 'react';
import type { UiComponent } from 'common/uiExtension';
import type { UiComponentProps } from '../UiView';
import { Card, Divider, Grid, Stack, Tabs } from './layout';
import {
  Details,
  Empty,
  Icon,
  Image,
  Loading,
  McText,
  PlayerHead,
  PlayerName,
  PlayerSkin,
  Progress,
  Stat,
  Table,
  Tag,
  Text,
  Title,
  Tooltip,
} from './display';
import { Button, Input, Link, Segmented, Select, Switch } from './inputs';
import { Chart } from './Chart';

/** Desktop renderer for every component in the catalog. */
export const RENDERERS: Record<UiComponent, FC<UiComponentProps>> = {
  Stack, Grid, Card, Tabs, Divider,
  Text, Title, McText, Stat, Tag, Progress, Details, Table, Chart, Image, Icon,
  PlayerHead, PlayerSkin, PlayerName, Empty, Loading, Tooltip,
  Button, Link, Input, Select, Switch, Segmented,
};
