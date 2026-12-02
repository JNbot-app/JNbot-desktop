import type { FC } from 'react';
import type { UiComponent } from 'common/uiExtension';
import type { UiComponentProps } from '../UiView';
import { Card, Collapse, Divider, Grid, Stack, Tabs } from './layout';
import {
  Alert,
  Details,
  Empty,
  Icon,
  Image,
  List,
  Loading,
  McItem,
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
import { Button, Input, Link, NumberInput, Segmented, Select, Slider, Switch } from './inputs';
import { Chart } from './Chart';

/** Desktop renderer for every component in the catalog. */
export const RENDERERS: Record<UiComponent, FC<UiComponentProps>> = {
  Stack, Grid, Card, Tabs, Collapse, Divider,
  Text, Title, McText, Stat, Tag, Alert, Progress, Details, Table, List, Chart, Image, Icon,
  McItem, PlayerHead, PlayerSkin, PlayerName, Empty, Loading, Tooltip,
  Button, Link, Input, NumberInput, Slider, Select, Switch, Segmented,
};
