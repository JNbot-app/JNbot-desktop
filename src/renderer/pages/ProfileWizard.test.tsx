import { guessServerName, parseAddress } from '../components/profiles/wizardUtils';

describe('address helpers', () => {
  it('splits pasted addresses', () => {
    expect(parseAddress('https://Play.Example.net:25566/')).toEqual({
      host: 'play.example.net',
      port: 25566,
    });
    expect(parseAddress('play.example.net:')).toEqual({
      host: 'play.example.net',
      port: 25565,
    });
    expect(parseAddress('mc.hypixel.net')).toEqual({
      host: 'mc.hypixel.net',
      port: 25565,
    });
  });

  it('guesses a name from the host', () => {
    expect(guessServerName('play.jartexnetwork.com')).toBe('Jartexnetwork');
    expect(guessServerName('127.0.0.1')).toBe('');
  });
});
