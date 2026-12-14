import React, { useEffect, useState } from 'react';
import { Flex, Tooltip } from 'antd';
import type {
  DialogInput,
  DialogValue,
  ScreenPrompt,
} from '../../../../../../main/src/workers/workerTypes';
import AnsiText from '../../../../common/AnsiText';
import botEvents from '../../../../../utils/botEvents';
import DialogInputField from './DialogInputField';
import usePromptClick from './usePromptClick';
import ItemIcon from './ItemIcon';
import McText from './McText';
import useMcFonts from './useMcFonts';

type Dialog = Extract<ScreenPrompt, { kind: 'dialog' }>;

interface DialogViewProps {
  dialog: Dialog;
  botId: number;
}

// In GUI pixels, like the game
const BUTTON_HEIGHT = 20;
const BUTTON_GAP = 4;
const MIN_WIDTH = 200;
const MAX_SCALE = 2;
// The label's line sits 6 px from the button's top, inside its 2 px border
const LABEL_TOP = 6;
const BORDER = 2;

const initialValues = (inputs: DialogInput[]) =>
  Object.fromEntries(
    inputs.map((input) => [
      input.key,
      input.type === 'single_option'
        ? input.options[input.initial]?.id ?? ''
        : input.initial,
    ]),
  ) as Record<string, DialogValue>;

/** Content width of an element, following resizes. */
function useWidth(element: HTMLElement | null) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/**
 * Server dialog (1.21.6+): notice, confirmation, multi action, dialog list. Laid out in GUI
 * pixels and scaled to fit, so resource pack UIs drawn with custom glyphs line up.
 */
const DialogView: React.FC<DialogViewProps> = ({ dialog, botId }) => {
  const [values, setValues] = useState(() => initialValues(dialog.inputs));
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const available = useWidth(box);
  const onClick = usePromptClick(botId);
  const fonts = useMcFonts(botId, dialog.glyphs);

  const columns = Math.max(1, Math.min(dialog.columns, dialog.buttons.length));
  const buttonWidth = Math.max(0, ...dialog.buttons.map((button) => button.width));
  const width = Math.max(
    MIN_WIDTH,
    ...dialog.body.map((body) => body.width ?? 0),
    columns * buttonWidth + (columns - 1) * BUTTON_GAP,
  );
  const scale = Math.min(MAX_SCALE, available / width);

  const press = (button: number) => {
    const { click } = dialog.buttons[button];
    if (click) onClick(click);
    botEvents.action(botId, 'dialogAction', { button, values });
  };

  return (
    <div className="mc-dialog" ref={setBox}>
      {fonts && scale > 0 && (
        <>
          <McText
            runs={dialog.titleRuns}
            fonts={fonts}
            scale={scale}
            width={width}
            onClick={onClick}
          />
          {dialog.body.map((body, i) => (
            <Flex key={i} align="center" gap={8} className="mc-dialog-body">
              {body.item && (
                <span className="mc-dialog-item">
                  <ItemIcon name={body.item.name} size={32} />
                  {body.item.count > 1 && <span>{body.item.count}</span>}
                </span>
              )}
              {body.runs && (
                <McText
                  runs={body.runs}
                  fonts={fonts}
                  scale={scale}
                  width={body.width}
                  wrap
                  onClick={onClick}
                />
              )}
            </Flex>
          ))}
          {dialog.inputs.length > 0 && (
            <div className="mc-dialog-controls">
              {dialog.inputs.map((input) => (
                <DialogInputField
                  key={input.key}
                  input={input}
                  value={values[input.key]}
                  onChange={(value) =>
                    setValues((prev) => ({ ...prev, [input.key]: value }))
                  }
                />
              ))}
            </div>
          )}
          <div
            className="mc-dialog-buttons"
            style={{
              gridTemplateColumns: `repeat(${columns}, ${buttonWidth * scale}px)`,
              gap: BUTTON_GAP * scale,
            }}
          >
            {dialog.buttons.map((button, i) => (
              <Tooltip
                key={i}
                title={button.tooltip && <AnsiText>{button.tooltip}</AnsiText>}
              >
                <button
                  type="button"
                  className="mc-button"
                  style={{
                    width: button.width * scale,
                    height: BUTTON_HEIGHT * scale,
                  }}
                  onClick={() => press(i)}
                >
                  <McText
                    runs={button.runs}
                    fonts={fonts}
                    scale={scale}
                    width={button.width}
                    style={{
                      position: 'absolute',
                      left: -BORDER,
                      top: LABEL_TOP * scale - BORDER,
                    }}
                  />
                </button>
              </Tooltip>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default DialogView;
