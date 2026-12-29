"""Read the fields used for enrollment from a local .xlsx file."""

import datetime as dt
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET


HEADERS = {
    'фио': 'fullName', 'фио студента': 'fullName', 'фио обучающегося': 'fullName',
    'фамилия': 'lastName', 'имя': 'firstName', 'отчество': 'patronymic',
    'дата рождения': 'birthDate', 'группа': 'groupCode', '№ группы': 'groupCode',
    'номер группы': 'groupCode', 'учебная группа': 'groupCode',
    'id студента': 'sourceId', 'внутренний id': 'sourceId', 'id': 'sourceId',
}


class InvalidBirthDate(ValueError):
    pass


def birth_date(value, cell_type, epoch_1904):
    if re.fullmatch(r'\d+(?:\.0+)?', value) and cell_type == 'n':
        serial = int(value.split('.')[0])
        if not 1 <= serial <= 100_000 or (not epoch_1904 and serial == 60):
            raise ValueError()
        base = dt.date(1904, 1, 1) if epoch_1904 else dt.date(1899, 12, 31)
        adjustment = int(not epoch_1904 and serial > 60)
        return (base + dt.timedelta(days=serial - adjustment)).isoformat()
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0+)?Z?)?', value):
        return dt.date.fromisoformat(value[:10]).isoformat()
    match = re.fullmatch(r'(\d{1,2})[\s./,\-]+(\d{1,2})[\s./,\-]+(\d{4})', value)
    if match:
        day, month, year = map(int, match.groups())
        return dt.date(year, month, day).isoformat()
    raise ValueError()


def read_book(filename, requested_sheet=None):
    path = Path(filename)
    if path.suffix.lower() != '.xlsx' or path.stat().st_size > 8_388_608:
        raise ValueError('Выберите книгу .xlsx размером до 8 МБ.')
    with zipfile.ZipFile(path) as book:
        parts = book.namelist()
        if len(parts) > 2048 or len(parts) != len(set(parts)):
            raise ValueError('Повреждён каталог книги.')

        def xml(name):
            part = book.getinfo(name)
            if part.file_size > 16_777_216 or part.flag_bits & 1:
                raise ValueError('Часть книги защищена или превышает допустимый размер.')
            body = book.read(part)
            if b'\x00' in body or re.search(br'<!\s*(?:DOCTYPE|ENTITY)', body, re.I):
                raise ValueError('Книга содержит неподдерживаемую разметку.')
            return ET.fromstring(body)

        def string(node):
            return ''.join(child.text or '' for child in node.findall('.//{*}t'))

        workbook = xml('xl/workbook.xml')
        options = workbook.find('{*}workbookPr')
        epoch_1904 = options is not None and options.get('date1904', '0') in ('1', 'true')
        sheets = [item for item in workbook.findall('.//{*}sheet')
                  if item.get('state', 'visible') == 'visible' and
                  (requested_sheet is None or item.get('name') == requested_sheet)]
        if len(sheets) != 1:
            raise ValueError('Укажите один видимый лист с помощью --sheet.')
        sheet_id = next((value for key, value in sheets[0].attrib.items() if key.endswith('}id')), None)
        relations = xml('xl/_rels/workbook.xml.rels')
        target = next((item.get('Target', '') for item in relations if item.get('Id') == sheet_id
                       and item.get('TargetMode') != 'External'), '')
        sheet_path = posixpath.normpath(target.lstrip('/') if target.startswith('/') else 'xl/' + target)
        if not re.fullmatch(r'xl/worksheets/[\w.-]+\.xml', sheet_path):
            raise ValueError('Лист книги недоступен.')
        sources = xml('xl/sharedStrings.xml') if 'xl/sharedStrings.xml' in parts else None
        strings = [] if sources is None else [string(node) for node in sources]

        def cell_value(cell):
            kind = cell.get('t', 'n')
            if kind == 'e' or cell.find('{*}f') is not None:
                raise ValueError('Замените формулы и ошибки Excel обычными значениями.')
            if kind == 'inlineStr':
                return string(cell).strip(), kind
            value = cell.findtext('{*}v', '').strip()
            if kind == 's' and value:
                if not value.isascii() or not value.isdecimal() or int(value) >= len(strings):
                    raise ValueError('Книга содержит повреждённую ячейку.')
                value = strings[int(value)].strip()
            return value, kind

        columns, result, errors = {}, [], []
        for index, row in enumerate(xml(sheet_path).findall('.//{*}sheetData/{*}row'), 1):
            line = row.get('r', str(index))
            if not line.isascii() or not line.isdecimal() or not 1 <= int(line) <= 10001:
                raise ValueError('На листе слишком много строк или повреждена нумерация.')
            line = int(line)
            cells = [(re.sub(r'\d+$', '', cell.get('r', '')), cell) for cell in row]
            if not columns:
                headers = []
                for column, cell in cells:
                    label = cell_value(cell)[0].lower().replace('.', '')
                    field = HEADERS.get(' '.join(label.split()))
                    if field:
                        headers.append((column, field))
                fields = {field for _, field in headers}
                if {'birthDate', 'groupCode'} <= fields and ('fullName' in fields or {'lastName', 'firstName'} <= fields):
                    if len(headers) != len(fields):
                        raise ValueError('В заголовке повторяется один из столбцов реестра.')
                    columns = dict(headers)
                continue
            try:
                has_parts = 'lastName' in columns.values() and 'firstName' in columns.values()
                values = {columns[col]: cell_value(cell) for col, cell in cells
                          if col in columns and (not has_parts or columns[col] != 'fullName')}
                if not any(value for value, _ in values.values()):
                    continue
                fields = {key: value for key, (value, _) in values.items()}
                try:
                    fields['birthDate'] = birth_date(*values.get('birthDate', ('', '')), epoch_1904)
                except ValueError:
                    raise InvalidBirthDate('Проверьте дату рождения.') from None
                result.append({'line': line, **fields})
            except ValueError as error:
                errors.append({'line': line, 'error': str(error), 'kind': 'birth-date' if isinstance(error, InvalidBirthDate) else 'other'})
        if not columns:
            raise ValueError('Нужны столбцы «ФИО» или «Фамилия» и «Имя», а также «Дата рождения» и «Группа».')
        if not result and not errors:
            raise ValueError('В книге нет студентов.')
        return {'rows': result, 'errors': errors}


if __name__ == '__main__':
    try:
        print(json.dumps(read_book(*sys.argv[1:]), ensure_ascii=True))
    except (ValueError, KeyError, OSError, ET.ParseError, zipfile.BadZipFile) as error:
        message = str(error) if type(error) is ValueError else 'Не удалось прочитать книгу Excel.'
        print(json.dumps({'error': message}, ensure_ascii=True))
        sys.exit(1)
