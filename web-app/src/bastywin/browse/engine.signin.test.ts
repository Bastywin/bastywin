import { describe, expect, it } from 'vitest'
import { signInWall } from './engine'

describe('a sign-in page in place of the page asked for (12-25 baza.drom.ru -> my.drom.ru/sign)', () => {
  it('is reported, never read', () => {
    expect(signInWall('Вход на сайт или регистрация', 'https://my.drom.ru/sign?return=https%3A%2F%2Fbaza.drom.ru%2F', 'https://baza.drom.ru/perm/wheel/tire/', 900)).toMatch(/sign-in page .*never signs in/)
    expect(signInWall('Sign in', 'https://www.example.com/listings', 'https://www.example.com/listings', 600)).toMatch(/sign-in page/)
    expect(signInWall('Something', 'https://passport.yandex.ru/auth?retpath=x', 'https://market.yandex.ru/search?text=x', 3000)).toMatch(/sign-in page/)
  })
  it('leaves ordinary pages and asked sign-in pages alone', () => {
    expect(signInWall('Шины зимние 205/55 R16 — купить в Перми', 'https://baza.drom.ru/perm/wheel/tire/', 'https://baza.drom.ru/perm/wheel/tire/', 30000)).toBeUndefined()
    expect(signInWall('John Smith, author', 'https://blog.example.com/author/john', 'https://blog.example.com/author/john', 1200)).toBeUndefined()
    expect(signInWall('Log in', 'https://site.example/login', 'https://site.example/login', 500)).toBeUndefined()
    expect(signInWall('Sign in to see prices', 'https://shop.example/c/tyres', 'https://shop.example/c/tyres', 25000)).toBeUndefined()
  })
})
