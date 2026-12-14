import { useRef } from 'react';
import { Button } from 'antd';
import { LuArrowLeft, LuArrowRight } from 'react-icons/lu';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/** Back/forward through in-app history; disabled when there is nowhere to go. */
const HistoryButtons = () => {
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  useLocation(); // re-render on every navigation
  const lastIndex = useRef(0);

  // history v5 stores the entry's position in the stack as `idx`.
  const index: number = window.history.state?.idx ?? 0;
  // A push drops the forward entries; going back keeps them.
  if (navigationType === 'PUSH') lastIndex.current = index;
  else lastIndex.current = Math.max(lastIndex.current, index);

  return (
    <>
      <Button
        type="text"
        size="small"
        icon={<LuArrowLeft />}
        aria-label="Back"
        disabled={index <= 0}
        onClick={() => navigate(-1)}
      />
      <Button
        type="text"
        size="small"
        icon={<LuArrowRight />}
        aria-label="Forward"
        disabled={index >= lastIndex.current}
        onClick={() => navigate(1)}
      />
    </>
  );
};

export default HistoryButtons;
