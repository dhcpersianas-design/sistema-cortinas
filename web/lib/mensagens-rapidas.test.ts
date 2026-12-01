// node --experimental-strip-types --test (script "test" do web)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkWhatsappMensagem, numeroWhatsapp, preencherMensagem, primeiroNome, saudacaoAgora } from './mensagens-rapidas.ts';

const v = { nome: 'maria clara', saudacao: 'Boa tarde', vendedor: 'Gabriel', loja: 'DHC Persianas & Cortinas', instagram: '@dhcpersianas' };

test('troca as variáveis', () => {
  assert.equal(
    preencherMensagem('{saudacao}, {nome}! Aqui é {vendedor}, da {loja}.', v),
    'Boa tarde, Maria! Aqui é Gabriel, da DHC Persianas & Cortinas.',
  );
});

test('sem nome do cliente, o nome some junto com a vírgula', () => {
  assert.equal(preencherMensagem('Oi, {nome}! Tudo bem?', { ...v, nome: '' }), 'Oi! Tudo bem?');
  assert.equal(preencherMensagem('{saudacao}, {nome}! Tudo bem?', { ...v, nome: '  ' }), 'Boa tarde! Tudo bem?');
  assert.equal(preencherMensagem('Pode mandar a foto {nome}?', { ...v, nome: '' }), 'Pode mandar a foto?');
});

test('variável vazia tira a linha inteira; desconhecida fica', () => {
  const t = 'Obrigado!\nInstagram: {instagram}\nAté logo, {xyz}';
  assert.equal(preencherMensagem(t, { ...v, instagram: '' }), 'Obrigado!\nAté logo, {xyz}');
  assert.equal(preencherMensagem(t, v), 'Obrigado!\nInstagram: @dhcpersianas\nAté logo, {xyz}');
});

test('primeiro nome com maiúscula', () => {
  assert.equal(primeiroNome('  joão   silva '), 'João');
  assert.equal(primeiroNome(''), '');
});

test('saudação pelo horário de Curitiba', () => {
  assert.equal(saudacaoAgora(new Date('2026-12-01T11:00:00Z')), 'Bom dia'); // 8h
  assert.equal(saudacaoAgora(new Date('2026-12-01T17:00:00Z')), 'Boa tarde'); // 14h
  assert.equal(saudacaoAgora(new Date('2026-12-01T23:30:00Z')), 'Boa noite'); // 20h30
  assert.equal(saudacaoAgora(new Date('2026-12-01T02:30:00Z')), 'Boa noite'); // 23h30 do dia anterior
});

test('número do WhatsApp', () => {
  assert.equal(numeroWhatsapp('(41) 98837-5657'), '5541988375657');
  assert.equal(numeroWhatsapp('+55 41 98837-5657'), '5541988375657');
  assert.equal(numeroWhatsapp('041 98837-5657'), '5541988375657');
  assert.equal(numeroWhatsapp('4133334444'), '554133334444');
  assert.equal(numeroWhatsapp('+351 912 345 678'), '351912345678');
  assert.equal(numeroWhatsapp('123'), null);
  assert.equal(numeroWhatsapp(''), null);
  assert.equal(linkWhatsappMensagem('41988375657', 'Olá & até já'), 'https://wa.me/5541988375657?text=Ol%C3%A1%20%26%20at%C3%A9%20j%C3%A1');
  assert.equal(linkWhatsappMensagem('', 'Oi'), 'https://wa.me/?text=Oi');
});
