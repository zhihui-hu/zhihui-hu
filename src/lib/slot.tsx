import * as React from 'react';

type AnyProps = Record<string, unknown>;

function composeRefs<T>(
  ...refs: Array<React.Ref<T> | undefined>
): React.RefCallback<T> {
  return (node) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') {
        ref(node);
      } else {
        (ref as React.MutableRefObject<T | null>).current = node;
      }
    }
  };
}

function mergeProps(slotProps: AnyProps, childProps: AnyProps): AnyProps {
  const merged: AnyProps = { ...slotProps, ...childProps };

  for (const key of Object.keys(childProps)) {
    const slotValue = slotProps[key];
    const childValue = childProps[key];

    if (/^on[A-Z]/.test(key)) {
      if (typeof slotValue === 'function' && typeof childValue === 'function') {
        merged[key] = (...args: unknown[]) => {
          (childValue as (...a: unknown[]) => void)(...args);
          (slotValue as (...a: unknown[]) => void)(...args);
        };
      } else if (typeof slotValue === 'function') {
        merged[key] = slotValue;
      }
    } else if (key === 'style') {
      merged[key] = {
        ...(slotValue as React.CSSProperties | undefined),
        ...(childValue as React.CSSProperties | undefined),
      };
    } else if (key === 'className') {
      merged[key] = [slotValue, childValue].filter(Boolean).join(' ');
    }
  }

  return merged;
}

export interface SlottableProps {
  children: React.ReactNode;
}

export function Slottable({ children }: SlottableProps) {
  return <>{children}</>;
}

function isSlottable(
  child: React.ReactNode,
): child is React.ReactElement<SlottableProps, typeof Slottable> {
  return React.isValidElement(child) && child.type === Slottable;
}

export interface SlotProps extends React.HTMLAttributes<HTMLElement> {
  children?: React.ReactNode;
}

export const Slot = React.forwardRef<HTMLElement, SlotProps>(function Slot(
  { children, ...slotProps },
  forwardedRef,
) {
  const childrenArray = React.Children.toArray(children);
  const slottable = childrenArray.find(isSlottable);

  if (slottable) {
    const target = slottable.props.children;
    if (!React.isValidElement<AnyProps>(target)) return null;

    const newChildren = childrenArray.map((child) =>
      child === slottable ? (target.props.children as React.ReactNode) : child,
    );
    const childRef = target.props.ref as React.Ref<HTMLElement> | undefined;
    const merged = mergeProps(slotProps, target.props);
    if (forwardedRef || childRef) {
      merged.ref = composeRefs(forwardedRef, childRef);
    }
    return React.cloneElement(target, merged, ...newChildren);
  }

  if (!React.isValidElement<AnyProps>(children)) return null;

  const childRef = children.props.ref as React.Ref<HTMLElement> | undefined;
  const merged = mergeProps(slotProps, children.props);
  if (forwardedRef || childRef) {
    merged.ref = composeRefs(forwardedRef, childRef);
  }
  return React.cloneElement(children, merged);
});
