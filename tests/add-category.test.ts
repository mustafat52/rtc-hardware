import { describe, expect, it } from 'vitest';
import {
  addCategory,
  addProduct,
  allCategories,
  categoryNameError,
  emptyState,
  importProducts,
  parseProductCsv,
  updateProduct,
  RTC_CATEGORIES,
} from '../src/store';
import appSource from '../src/App.tsx?raw';
import freshSql from '../supabase/migrations/0001_secure_backend.sql?raw';
import upgradeSql from '../supabase/migrations/0006_add_category_manage_categories.sql?raw';

describe('add category in Manage Categories only', () => {
  it('validates empty and duplicate names (any case) with plain messages', () => {
    const s = emptyState();
    expect(categoryNameError(s, '')).toBe('Enter a category name');
    expect(categoryNameError(s, '   ')).toBe('Enter a category name');
    expect(categoryNameError(s, 'king')).toBe('A category with this name already exists');
    expect(categoryNameError(s, ' Asian Paints ')).toBe('A category with this name already exists');
    expect(categoryNameError(s, 'Sanitary')).toBe('');
  });

  it('new category appends after RTC 14 and is usable in Add Product + filters', () => {
    let s = emptyState();
    s = addCategory(s, '  Sanitary  ');
    expect(allCategories(s)).toEqual([...RTC_CATEGORIES, 'Sanitary']);
    s = addProduct(s, {
      name: 'Tap', code: '901', category: 'sanitary', brand: '',
      unit: 'pcs', sellingPrice: 500, openingStock: 4, openingCost: 300,
    });
    // Exact existing spelling is stored; filter list contains it last.
    expect(s.products[0].category).toBe('Sanitary');
    expect(allCategories(s)[allCategories(s).length - 1]).toBe('Sanitary');
  });

  it('Add/Edit Product cannot invent a category', () => {
    const s = emptyState();
    expect(() => addProduct(s, {
      name: 'Tap', code: '901', category: 'Sanitary', brand: '',
      unit: 'pcs', sellingPrice: 500, openingStock: 4, openingCost: 300,
    })).toThrow(/does not exist.*Manage Categories/);
    expect(allCategories(s)).toEqual([...RTC_CATEGORIES]); // nothing created

    const withProduct = addProduct(s, {
      name: 'Lock', code: '902', category: 'LOCK', brand: '',
      unit: 'pcs', sellingPrice: 500, openingStock: 4, openingCost: 300,
    });
    expect(() => updateProduct(withProduct, withProduct.products[0].id, { category: 'Sanitary' }))
      .toThrow(/does not exist.*Manage Categories/);
    const moved = updateProduct(withProduct, withProduct.products[0].id, { category: 'brush' });
    expect(moved.products[0].category).toBe('BRUSH');
  });

  it('owner CSV import still creates categories named in the sheet', () => {
    const csv = [
      'name,code,category,brand,unit,selling price,opening stock,opening cost',
      'Tap,901,Sanitary,,pcs,500,4,300',
    ].join('\n');
    const { state, summary } = importProducts(emptyState(), parseProductCsv(csv), 'skip');
    expect(summary.added).toBe(1);
    expect(summary.errors).toEqual([]);
    expect(allCategories(state)[allCategories(state).length - 1]).toBe('Sanitary');
    expect(state.products[0].category).toBe('Sanitary');
  });

  it('UI: Add section inside Manage Categories, no add option in product form', () => {
    expect(appSource).not.toContain('+ Add new category');
    expect(appSource).not.toContain('__new');
    const manage = appSource.slice(appSource.indexOf('function ManageCategoriesModal'));
    expect(manage).toContain('Add category');
    expect(manage).toContain('label="Add Category"');
    expect(manage).toContain('Only the shop owner can add, rename or delete categories.');
    const form = appSource.slice(
      appSource.indexOf('function ProductFormModal'),
      appSource.indexOf('function Products('),
    );
    expect(form).not.toContain('createCategory');
    expect(form).toContain('<option value="">{DASH}</option>'); // category may stay blank
  });

  it('SQL: create_category owner-only, product paths reject unknown categories', () => {
    for (const sql of [freshSql, upgradeSql]) {
      const createCategory = sql.slice(sql.indexOf('create or replace function public.create_category'));
      expect(createCategory).toContain('public.require_owner()');
      expect(createCategory).toContain('A category with this name already exists');
      expect(createCategory).toContain('max(sort_order), 0) + 1');
      const trigger = sql.slice(
        sql.indexOf('create or replace function public.ensure_product_category'),
        sql.indexOf('create or replace function public.create_product'),
      );
      expect(trigger).toContain('does not exist. Choose one from the list');
      expect(trigger).not.toContain('insert into public.categories');
      const createProduct = sql.slice(
        sql.indexOf('create or replace function public.create_product'),
        sql.indexOf('create or replace function public.create_category'),
      );
      expect(createProduct).toContain('does not exist. Choose one from the list');
      expect(createProduct).not.toContain('insert into public.categories');
    }
    // Owner CSV import (owner-only RPC) still creates sheet categories.
    const importFn = freshSql.slice(freshSql.indexOf('create or replace function public.import_products'));
    expect(importFn).toContain('public.require_owner()');
    expect(importFn).toContain('insert into public.categories');
  });
});
