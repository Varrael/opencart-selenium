const assert = require('node:assert/strict');
const { before, beforeEach, afterEach, test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Builder, By, until } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');

const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:8081/';
const timeout = 10000;
let driver;

before(async () => {
  const response = await fetch(baseUrl, { signal: AbortSignal.timeout(timeout) });
  assert.equal(response.status, 200, 'Главная страница должна отвечать HTTP 200');
  assert.match(await response.text(), /id="common-home"/, 'По BASE_URL должна открываться витрина OpenCart');
});

beforeEach(async () => {
  const options = new chrome.Options().addArguments('--window-size=1440,1000');
  if (!process.env.SHOW_BROWSER) options.addArguments('--headless=new');
  driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build();
  await driver.manage().setTimeouts({ pageLoad: 30000 });
  await driver.get(baseUrl);
});

afterEach(async () => {
  if (driver) {
    const current = driver;
    driver = undefined;
    await current.quit();
  }
});

async function visible(selector) {
  const element = await driver.wait(until.elementLocated(By.css(selector)), timeout, selector);
  return driver.wait(until.elementIsVisible(element), timeout, selector);
}

async function click(selector) {
  const element = await visible(selector);
  await driver.executeScript('arguments[0].scrollIntoView({block: "center", behavior: "instant"})', element);
  await element.click();
}

async function search(query) {
  await (await visible('#search input')).sendKeys(query);
  await click('#search button');
  await visible('#product-search');
}

async function openMacBook() {
  await search('MacBook');
  await (await driver.findElement(By.linkText('MacBook'))).click();
  assert.equal(await (await visible('#product-info h1')).getText(), 'MacBook');
}

async function openCartWithMacBook() {
  await openMacBook();
  await click('#button-cart');
  await click('#alert .alert-success a[href*="checkout/cart"]');
  assert.equal(await (await visible('#shopping-cart tbody .text-wrap a')).getText(), 'MacBook');
}

test('Главная страница показывает каталог с названиями и ценами товаров', async () => {
  await visible('#common-home .product-thumb');
  const cards = await driver.findElements(By.css('#common-home .product-thumb'));
  assert.ok(cards.length > 0);
  for (const card of cards) {
    assert.ok((await card.findElement(By.css('h4 a')).getText()).trim());
    assert.match(await card.findElement(By.css('.price-new')).getText(), /\d/);
  }
});

test('Поиск MacBook возвращает подходящие модели', async () => {
  await search('MacBook');
  await visible('#product-list .product-thumb');
  const links = await driver.findElements(By.css('#product-list h4 a'));
  const names = await Promise.all(links.map(link => link.getText()));
  assert.ok(names.includes('MacBook'));
  assert.ok(names.includes('MacBook Air'));
  assert.ok(names.every(name => name.includes('MacBook')));
});

test('Поиск отсутствующего товара показывает сообщение и пустую выдачу', async () => {
  await search('no-such-item-' + randomUUID());
  assert.match(await (await visible('#product-search #content')).getText(), /no product that matches/i);
  assert.equal((await driver.findElements(By.css('#product-list .product-thumb'))).length, 0);
});

test('Карточка MacBook показывает модель, цену и изображение выбранного товара', async () => {
  await openMacBook();
  assert.match(await (await visible('#product-info #content')).getText(), /Product Code:\s*Product 16/i);
  assert.match(await (await visible('#product-info h2 .price-new')).getText(), /\d/);
  assert.equal(await (await visible('#product-info .image img')).getAttribute('alt'), 'MacBook');
});

test('Ссылка на производителя открывает каталог Apple с выбранным товаром', async () => {
  await openMacBook();
  await (await driver.findElement(By.linkText('Apple'))).click();
  assert.equal(await (await visible('#product-manufacturer #content h2')).getText(), 'Apple');
  const links = await driver.findElements(By.css('#content .product-thumb h4 a'));
  assert.ok((await Promise.all(links.map(link => link.getText()))).includes('MacBook'));
});

test('Корзина нового посетителя пуста', async () => {
  await click('#top a[title="Shopping Cart"]');
  assert.match(await (await visible('#content')).getText(), /Your shopping cart is empty!/);
});

test('Добавленный MacBook появляется в корзине в количестве одной штуки', async () => {
  await openCartWithMacBook();
  assert.equal(await (await visible('#shopping-cart input[name="quantity"]')).getAttribute('value'), '1');
  assert.equal((await driver.findElements(By.css('#shopping-cart tbody tr'))).length, 1);
});

async function subtotalCents() {
  const value = await driver.findElement(By.xpath('//tfoot[@id="checkout-total"]/tr[td/strong="Sub-Total"]/td[last()]'));
  const dollars = (await value.getText()).replace(/[^\d.]/g, '');
  assert.ok(Number(dollars) > 0, 'Подытог корзины должен быть положительным');
  return Math.round(Number(dollars) * 100);
}

test('Изменение количества удваивает подытог до налогов и сохраняется при обновлении', async () => {
  await openCartWithMacBook();
  const row = '#shopping-cart tbody tr';
  const originalSubtotal = await subtotalCents();
  const quantity = await visible(row + ' input[name="quantity"]');
  await quantity.clear();
  await quantity.sendKeys('2');
  await click(row + ' button[title="Update"]');
  await driver.wait(until.stalenessOf(quantity), timeout);
  await driver.navigate().refresh();
  assert.equal(await (await visible(row + ' input[name="quantity"]')).getAttribute('value'), '2');
  assert.equal(await subtotalCents(), 2 * originalSubtotal);
});

test('Удаление последнего товара возвращает корзину в пустое состояние', async () => {
  await openCartWithMacBook();
  const remove = await visible('#shopping-cart button[title="Remove"]');
  await remove.click();
  await driver.wait(until.stalenessOf(remove), timeout);
  await driver.navigate().refresh();
  assert.match(await (await visible('#content')).getText(), /Your shopping cart is empty!/);
});

test('Список желаний гостя открывает форму входа', async () => {
  await click('#wishlist-total');
  await visible('#account-login #form-login');
  assert.equal(await (await visible('#form-login h2')).getText(), 'Returning Customer');
});

test('Вход с неизвестным адресом показывает ошибку авторизации', async () => {
  await click('#wishlist-total');
  await (await visible('#input-email')).sendKeys(randomUUID() + '@example.test');
  await (await visible('#input-password')).sendKeys('demo-password');
  await click('#form-login button[type="submit"]');
  assert.match(await (await visible('#alert .alert-danger')).getText(), /No match for E-Mail Address and\/or Password/i);
  await visible('#form-login');
});

test('Пустая форма обратной связи показывает ошибки для всех обязательных полей', async () => {
  await click('#top a[href*="information/contact"]');
  await click('#form-contact button[type="submit"]');
  assert.match(await (await visible('#error-name')).getText(), /3 and 32/);
  assert.match(await (await visible('#error-email')).getText(), /valid/i);
  assert.match(await (await visible('#error-enquiry')).getText(), /10 and 3000/);
});
