function uploadValidation(components) {
  if (components.length < 3) return 'Plugin must have at least 3 components';
  if (components.length > 2000)
    return 'Plugin cannot have more than 2000 components';
  if (components.find((c) => c.type === 506))
    return 'Plugin cannot contain the discord message component';
  if (!components.find((c) => c.type === 0))
    return 'Plugin must contain the start plugin component';

  return null;
}

export { uploadValidation };
