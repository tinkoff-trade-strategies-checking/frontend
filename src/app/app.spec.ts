import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTaiga } from '@taiga-ui/core';
import { App } from './app';
import { STUB_MODE } from './core/api-mode';
import { AuthService } from './core/auth/auth.service';
import { routes } from './app.routes';
import { StubSessionRegistry } from './shared/stub-session-registry';
import { UiModeService } from './shared/ui-mode.service';

@Component({
  selector: 'app-dummy-route',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
})
class DummyRoute {}

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        provideTaiga(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
  });

  it('показывает кобальтовый логотип и бренд «Честная проверка» без сторонних названий', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const header = root.querySelector('header');
    expect(header?.querySelector('.brand-title')?.textContent?.trim()).toBe('Честная проверка');
    expect(header?.querySelector('.brand-badge')?.textContent?.trim()).toBe('Тренажёр стратегий');
    expect(header?.querySelector('.brand-logo rect')?.getAttribute('fill')).toBe('#2563EB');
    expect(header?.textContent).not.toMatch(/т-инвестиц|янтарн/i);
  });

  it('показывает разделы новой сессии, инструментов, арены, мастерской, отчёта и истории', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const links = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('nav a')).map(
      (a) => a.textContent?.trim(),
    );
    expect(links).toEqual([
      'Новая сессия',
      'Инструменты',
      'Арена',
      'Мастерская',
      'Отчёт',
      'История',
    ]);

    const navLinks = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('nav a'),
    ) as HTMLAnchorElement[];
    const reportLink = navLinks.find((a) => a.textContent?.trim() === 'Отчёт');
    expect(reportLink?.getAttribute('href')).toBe('/report/S-0103');

    TestBed.inject(StubSessionRegistry).markFinished('S-0106', {
      playedDays: 5,
      finishedEarly: true,
      netReturnPct: 1.5,
    });
    fixture.detectChanges();
    expect(reportLink?.getAttribute('href')).toBe('/report/S-0106');
  });

  it('подсвечивает пункт «Отчёт» на любом маршруте /report/:id и не подсвечивает на /history', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([
          { path: 'report/:id', component: DummyRoute },
          { path: 'history', component: DummyRoute },
          { path: '**', component: DummyRoute },
        ]),
        provideTaiga(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(App);
    const router = TestBed.inject(Router);
    fixture.detectChanges();

    const findNavLink = (title: string): HTMLAnchorElement | undefined =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('nav a')).find(
        (a) => a.textContent?.trim() === title,
      ) as HTMLAnchorElement | undefined;

    await router.navigateByUrl('/report/S-0105');
    fixture.detectChanges();
    expect(findNavLink('Отчёт')?.classList.contains('active')).toBe(true);
    expect(findNavLink('История')?.classList.contains('active')).toBe(false);

    await router.navigateByUrl('/report/S-0103');
    fixture.detectChanges();
    expect(findNavLink('Отчёт')?.classList.contains('active')).toBe(true);

    await router.navigateByUrl('/history');
    fixture.detectChanges();
    expect(findNavLink('Отчёт')?.classList.contains('active')).toBe(false);
    expect(findNavLink('История')?.classList.contains('active')).toBe(true);
  });

  describe('маршруты', () => {
    async function open(url: string): Promise<{ path: string; heading: string | undefined }> {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(url);
      harness.detectChanges();
      return {
        path: TestBed.inject(Location).path(),
        heading: (harness.routeNativeElement as HTMLElement | null)
          ?.querySelector('h1')
          ?.textContent?.trim(),
      };
    }

    it('пустой путь ведёт на арену', async () => {
      expect(await open('/')).toEqual({ path: '/arena', heading: 'Арена' });
    }, 15_000);

    it('/workshop открывает мастерскую', async () => {
      expect(await open('/workshop')).toEqual({ path: '/workshop', heading: 'Мастерская' });
    });

    it('/new открывает экран новой сессии', async () => {
      expect(await open('/new')).toEqual({ path: '/new', heading: 'Новая сессия' });
    });

    it('/instruments открывает каталог инструментов', async () => {
      expect(await open('/instruments')).toEqual({ path: '/instruments', heading: 'Инструменты' });
    });

    it('/report/:id открывает отчёт по маршруту', async () => {
      const res = await open('/report/S-0103');
      expect(res.path).toBe('/report/S-0103');
    });

    it('/report без id ведёт на завершённую демо-сессию S-0103', async () => {
      const res = await open('/report');
      expect(res.path).toBe('/report/S-0103');
    });

    it('/history открывает историю сессий и прогонов', async () => {
      expect(await open('/history')).toEqual({
        path: '/history',
        heading: 'История сессий и прогонов',
      });
    });

    it('неизвестный путь ведёт на арену', async () => {
      expect(await open('/nope/nothing')).toEqual({ path: '/arena', heading: 'Арена' });
    });
  });

  it('настоящий режим без входа: навигация скрыта, чтобы не показывать нерабочие пункты на /login', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideTaiga(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: STUB_MODE, useValue: false },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('nav')).toBeNull();
    expect(root.querySelector('.user')).toBeNull();
  });

  it('настоящий режим: без арены и отчёта в навигации, с почтой и кнопкой выхода', async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideTaiga(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: STUB_MODE, useValue: false },
      ],
    }).compileComponents();
    TestBed.inject(AuthService).user.set({
      id: 'u',
      email: 'a@b.c',
      role: 'USER',
      guest: false,
      uiMode: 'beginner',
    });

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const links = Array.from(root.querySelectorAll('nav a')).map((a) => a.textContent?.trim());
    expect(links).toEqual(['Новая сессия', 'Инструменты', 'Мастерская', 'История']);
    expect(root.querySelector('.user')?.textContent).toContain('a@b.c');
    expect(root.querySelector('.user button')?.textContent).toContain('Выйти');
  });

  it('переключает тему через кнопку #theme-toggle и обновляет атрибут tuiTheme', () => {
    localStorage.clear();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const tuiRoot = root.querySelector('tui-root');
    const toggleBtn = root.querySelector<HTMLButtonElement>('#theme-toggle');

    expect(tuiRoot?.getAttribute('tuiTheme')).toBe('dark');
    expect(toggleBtn?.textContent).toContain('Светлая');

    toggleBtn?.click();
    fixture.detectChanges();

    expect(tuiRoot?.getAttribute('tuiTheme')).toBe('light');
    expect(toggleBtn?.textContent).toContain('Тёмная');
  });

  it('переключает режим Базовый / Профи и открывает словарь инвестора из шапки', () => {
    localStorage.clear();
    const fixture = TestBed.createComponent(App);
    const uiMode = TestBed.inject(UiModeService);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const basicBtn = root.querySelector<HTMLButtonElement>('#mode-basic');
    const proBtn = root.querySelector<HTMLButtonElement>('#mode-pro');
    const glossaryBtn = root.querySelector<HTMLButtonElement>('#glossary-toggle');

    expect(basicBtn?.textContent?.trim()).toBe('Базовый');
    expect(proBtn?.textContent?.trim()).toBe('Профи');
    expect(uiMode.mode()).toBe('basic');

    proBtn?.click();
    fixture.detectChanges();
    expect(uiMode.mode()).toBe('pro');

    basicBtn?.click();
    fixture.detectChanges();
    expect(uiMode.mode()).toBe('basic');

    expect(root.querySelector('[role="dialog"]')).toBeNull();
    glossaryBtn?.click();
    fixture.detectChanges();
    expect(root.querySelector('[role="dialog"]')?.textContent).toContain('Словарь инвестора');

    root.querySelector<HTMLButtonElement>('button[aria-label="Закрыть словарь"]')?.click();
    fixture.detectChanges();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it('в гостевом режиме показывает бейдж «Гость» вместо email и закрываемый баннер', () => {
    const fixture = TestBed.createComponent(App);
    const auth = TestBed.inject(AuthService);
    auth.user.set({
      id: 'g-1',
      email: 'guest-abc123@demo.local',
      role: 'USER',
      guest: true,
      uiMode: 'beginner',
    });
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="guest-badge"]')?.textContent?.trim()).toBe('Гость');
    expect(root.textContent).not.toContain('guest-abc123@demo.local');
    expect(root.querySelector('#guest-login-btn')?.textContent?.trim()).toBe('Войти в аккаунт');
    expect(root.querySelector('[data-testid="guest-banner"]')?.textContent).toContain(
      'Вы в гостевом режиме',
    );

    root
      .querySelector<HTMLButtonElement>('button[aria-label="Скрыть уведомление о гостевом режиме"]')
      ?.click();
    fixture.detectChanges();
    expect(root.querySelector('[data-testid="guest-banner"]')).toBeNull();
  });
});
